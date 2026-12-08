// Agendar atendimento com a cobrança decidida no ato (tarefa 1.15), contra o Supabase LOCAL com o
// seed (ver login.spec.ts). Clínica própria: o teste cria paciente, serviço, venda e
// profissionais por SQL. Março e abril de 2027, datas fixas.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { accept, confirmModal } from './helpers/confirm'
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const s = ptPT.agenda.schedule
const ORG = '19e15000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '19e15000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-agendar',
  orgName: 'Clínica E2E Agendar',
  email: 'agendar-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '19e15000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'agendar-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '19e15000-0000-4000-8000-0000000000e1'
const PATIENT = '19e15000-0000-4000-8000-0000000000f1'
const OTHER = '19e15000-0000-4000-8000-0000000000f2'
const ROOM = '19e15000-0000-4000-8000-0000000000d1'
const SALE = '19e15000-0000-4000-8000-0000000000c1'

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [PAULO.userId])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents) values ($1, $2, 'Fisioterapia', 60, true, true, 15000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.rooms (id, organization_id, name, capacity) values ($1, $2, 'Sala Azul', 4)`,
    [ROOM, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $3, 'Maria Agenda Teste', '+351912151001'),
            ($2, $3, 'Rui Sem Pacote', '+351912151002')`,
    [PATIENT, OTHER, ORG],
  )
  // Pacote de 5 da Maria, sem responsável pela venda.
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
       client_request_id, service_pack_id)
     values ($1, $2, $3, $4, 'package', 5, 65000, 0, 65000, 13000, 'upfront', gen_random_uuid(), $5)`,
    [SALE, ORG, PATIENT, SERVICE, await addPack(ORG, SERVICE, 5, 65000)],
  )
})
test.afterAll(cleanup)

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

const panel = (page: Page) => page.getByTestId('side-panel')
const submit = (page: Page, name: string = s.submit) =>
  panel(page).getByRole('button', { name, exact: true })

async function choose(page: Page, patient: string) {
  const p = panel(page)
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill(patient.split(' ')[0])
  await p.getByRole('button', { name: new RegExp(patient) }).click()
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Fisioterapia' })
}

async function fillWhen(page: Page, date: string, time: string) {
  const p = panel(page)
  await p.getByLabel(s.when.professional, { exact: true }).selectOption({ label: 'Dr. Paulo' })
  await p.getByLabel(s.when.date, { exact: true }).fill(date)
  await p.getByLabel(s.when.start, { exact: true }).fill(time)
}

const appointmentsOn = (day: string) =>
  db<{ hhmm: string; charge_kind: string; price_cents: string | null; sale_id: string | null }>(
    `select to_char(starts_at at time zone 'Europe/Lisbon', 'HH24:MI') as hhmm, charge_kind,
            price_cents, sale_id
       from public.appointments
      where organization_id = $1 and (starts_at at time zone 'Europe/Lisbon')::date = $2::date
      order by starts_at`,
    [ORG, day],
  )

const entriesOn = (day: string) =>
  db<{ amount_cents: string; status: string }>(
    `select amount_cents, status from public.finance_entries
      where organization_id = $1 and due_date = $2::date and appointment_id is not null`,
    [ORG, day],
  )

test('clicar no horário livre abre preenchido; o pacote vem sugerido; avulsa gera a receita', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto('/agenda?v=day&d=2027-03-15')
  // Segunda-feira: a grade começa às 08:00 e tem 64 px por hora.
  await page
    .getByTestId('agenda-column')
    .first()
    .click({ position: { x: 60, y: 135 } })

  const p = panel(page)
  await expect(p).toBeVisible()
  await expect(p.getByLabel(s.when.date, { exact: true })).toHaveValue('2027-03-15')
  await expect(p.getByLabel(s.when.start, { exact: true })).toHaveValue('10:00')
  await expect(p.getByLabel(s.when.professional, { exact: true })).toHaveValue(PAULO.userId)
  await expect(p.getByText(s.charge.pickFirst)).toBeVisible()

  await choose(page, 'Maria Agenda Teste')
  // O cabeçalho acompanha a duração.
  await expect(p).toContainText('10:00–11:00 · Dr. Paulo')
  await p.getByRole('button', { name: s.when.plus, exact: true }).click()
  await expect(p).toContainText('10:00–11:05 · Dr. Paulo')
  await p.getByRole('button', { name: '60', exact: true }).click()
  await expect(p).toContainText(s.when.ends.replace('{time}', '11:00'))

  const sale = p.getByRole('radio', { name: s.charge.sale })
  await expect(sale).toBeChecked()
  await expect(p.getByText(s.charge.suggested, { exact: true })).toBeVisible()
  await expect(p.getByText(s.charge.occupies.replace('{remaining}', '5'))).toBeVisible()
  await expect(p.getByText(s.charge.noOwner)).toBeVisible()
  await expect(p.getByLabel(s.when.room, { exact: true })).toContainText(
    s.when.roomUse.replace('{name}', 'Sala Azul').replace('{used}', '0').replace('{capacity}', '4'),
  )

  await p.getByRole('radio', { name: s.charge.single }).click()
  // 1.32-I: o preço de tabela aparece só para leitura.
  await expect(p.getByTestId('schedule-price-value')).toHaveText('150,00 €')
  await submit(page).click()
  await expect(panel(page)).toBeHidden()
  await expect(page.getByText(s.created)).toBeVisible()

  await expect(
    page.getByTestId('appointment-card').filter({ hasText: 'Maria Agenda Teste' }),
  ).toContainText(ptPT.agenda.charge.single)
  expect(await appointmentsOn('2027-03-15')).toEqual([
    { hhmm: '10:00', charge_kind: 'single', price_cents: '15000', sale_id: null },
  ])
  expect(await entriesOn('2027-03-15')).toEqual([{ amount_cents: '15000', status: 'pending' }])
  await page.goto('/financeiro/lancamentos?mes=2027-03')
  await expect(
    page.getByTestId('column-income').getByTestId('finance-entry').filter({ hasText: '150,00' }),
  ).toBeVisible()
})

test('em feriado avisa e só grava com "Agendar mesmo assim"', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto('/agenda?v=day&d=2027-03-15')
  await page.getByRole('button', { name: s.button, exact: true }).click()
  const p = panel(page)
  await choose(page, 'Rui Sem Pacote')
  // Sem pacote: nenhuma cobrança vem marcada.
  await expect(p.getByRole('radio', { name: s.charge.single })).not.toBeChecked()
  await expect(p.getByRole('radio', { name: s.charge.courtesy })).not.toBeChecked()
  await expect(p.getByRole('radio', { name: s.charge.sale })).toHaveCount(0)
  await fillWhen(page, '2027-04-25', '10:00')
  await submit(page).click()
  await expect(p.getByRole('alert').filter({ hasText: s.errors.pickCharge })).toBeVisible()
  await p.getByRole('radio', { name: s.charge.courtesy }).click()
  await submit(page).click()
  await expect(p.getByTestId('schedule-issues')).toContainText(s.issues.holiday)
  expect(await appointmentsOn('2027-04-25')).toEqual([])
  // O que foi escolhido continua no formulário.
  await expect(p.getByLabel(s.when.start, { exact: true })).toHaveValue('10:00')
  await submit(page, s.submitAnyway).click()
  await expect(panel(page)).toBeHidden()
  expect(await appointmentsOn('2027-04-25')).toMatchObject([{ charge_kind: 'courtesy' }])
  expect(await entriesOn('2027-04-25')).toEqual([])
})

test('usar o pacote com clique duplo cria um atendimento só, sem cobrança', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto('/agenda?v=day&d=2027-03-16')
  await page.getByRole('button', { name: s.button, exact: true }).click()
  await choose(page, 'Maria Agenda Teste')
  await fillWhen(page, '2027-03-16', '14:00')
  await expect(panel(page).getByRole('radio', { name: s.charge.sale })).toBeChecked()
  await submit(page).dblclick()
  await expect(panel(page)).toBeHidden()
  expect(await appointmentsOn('2027-03-16')).toEqual([
    { hhmm: '14:00', charge_kind: 'package', price_cents: null, sale_id: SALE },
  ])
  expect(await entriesOn('2027-03-16')).toEqual([])
})

test('o profissional agenda pela ficha do paciente, só para si, no celular', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, PAULO.email)
  // A casca do celular esconde o nome da clínica: encolhe depois de entrar.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/pacientes')
  await page
    .getByTestId('patient-card')
    .filter({ hasText: 'Rui Sem Pacote' })
    .getByRole('link', { name: 'Rui Sem Pacote', exact: true })
    .click()
  await page.getByRole('button', { name: 'Marcar', exact: true }).click()
  const p = panel(page)
  await expect(p).toContainText('Rui Sem Pacote')
  const professional = p.getByLabel(s.when.professional, { exact: true })
  await expect(professional).toHaveValue(PAULO.userId)
  await expect(professional.locator('option', { hasText: 'Ana Gestora' })).toHaveCount(0)
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Fisioterapia' })
  await p.getByLabel(s.when.date, { exact: true }).fill('2027-03-17')
  await p.getByLabel(s.when.start, { exact: true }).fill('09:00')
  await p.getByRole('radio', { name: s.charge.single }).click()
  // 1.32-I: o Profissional não vê valores nem tem agenda.price_override: o bloco do preço não
  // aparece (nem valor, nem "Alterar preço"); grava o preço de tabela.
  await expect(p.getByTestId('schedule-price')).toHaveCount(0)
  await expect(p.getByRole('button', { name: s.charge.changePrice, exact: true })).toHaveCount(0)
  // Mais opções: lançar já como Falta.
  await p.getByRole('button', { name: s.more, exact: true }).click()
  await p.getByRole('radio', { name: ptPT.agenda.status.no_show, exact: true }).click()
  // A janela do motivo (1.27).
  await confirmModal(page).getByRole('radio', { name: 'Esqueceu', exact: true }).click()
  await accept(page, ptPT.agenda.reason.save)
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
  await submit(page).click()
  await expect(panel(page)).toBeHidden()
  const rows = await db<{ status: string; price_cents: string }>(
    `select status, price_cents from public.appointments
      where organization_id = $1 and patient_id = $2 and starts_at = '2027-03-17T09:00:00Z'`,
    [ORG, OTHER],
  )
  expect(rows).toEqual([{ status: 'no_show', price_cents: '15000' }])
  expect(await entriesOn('2027-03-17')).toEqual([{ amount_cents: '15000', status: 'pending' }])
})
