// Tarefa 1.10c contra o Supabase LOCAL com o seed (ver login.spec.ts): packs prontos na Nova
// venda, desconto explicado (ⓘ no computador e ao toque no celular), Agendar com serviço só de
// pacote sem venda ("Vender pacote" e "Cobrança a definir"), resolver a cobrança no painel e o
// número do seguro na ficha. Clínica própria; dados por SQL.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
// Servidor de desenvolvimento frio compila cada tela na primeira visita (lição de 07/12).
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const s = ptPT.sales.panel
const sc = ptPT.agenda.schedule
const ap = ptPT.agenda.panel
const pb = ptPT.priceBreakdown
const ORG = '1a10c000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a10c000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-packs',
  orgName: 'Clínica E2E Packs',
  email: 'packs-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '1a10c000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'packs-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const PILATES = '1a10c000-0000-4000-8000-0000000000e1'
const PATIENT = '1a10c000-0000-4000-8000-0000000000f1'
const PATIENT2 = '1a10c000-0000-4000-8000-0000000000f2'
const INSURANCE = '1a10c000-0000-4000-8000-0000000000b1'

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [PAULO.userId])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  // Pilates 10: só pacote, avulso 70,00 € (valor cheio), faixa de 6+ a 65,00 €, packs 5 x 300 e
  // 10 x 550.
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents, package_discount_enabled)
     values ($1, $2, 'Pilates 10', 60, false, true, 7000, true)`,
    [PILATES, ORG],
  )
  await db(
    `insert into public.service_package_tiers (organization_id, service_id, min_qty, unit_price_cents)
     values ($1, $2, 6, 6500)`,
    [ORG, PILATES],
  )
  await db(
    `insert into public.service_packs (organization_id, service_id, sessions, total_cents, sort)
     values ($1, $2, 5, 30000, 0), ($1, $2, 10, 55000, 1)`,
    [ORG, PILATES],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $3, 'Maria Pack Teste', '+351912110001'),
            ($2, $3, 'Rita Agenda Pack', '+351912110002')`,
    [PATIENT, PATIENT2, ORG],
  )
  await db(
    `insert into public.insurances (id, organization_id, name) values ($1, $2, 'Seguro E2E')`,
    [INSURANCE, ORG],
  )
})
test.afterAll(cleanup)

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  // No celular o nome da clínica fica no menu recolhido: basta ter saído do login.
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
}

const top = (page: Page) => page.getByTestId('side-panel').last()

async function openNewSale(page: Page, patient: string) {
  await page.goto('/vendas')
  await page.getByRole('button', { name: ptPT.sales.new, exact: true }).first().click()
  const p = top(page)
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill(patient.split(' ')[0])
  await p.getByRole('button', { name: new RegExp(patient) }).click()
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Pilates 10' })
  return p
}

const packLabel = (sessions: number, total: string) =>
  s.packs.option.replace('{sessions}', String(sessions)).replace('{total}', total)

test('Nova venda: packs prontos com o primeiro marcado, desconto explicado e aviso fora do pack', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const p = await openNewSale(page, 'Maria Pack Teste')

  const five = p.getByRole('radio', { name: packLabel(5, '300,00 €') })
  const ten = p.getByRole('radio', { name: packLabel(10, '550,00 €') })
  await expect(five).toHaveAttribute('aria-checked', 'true')
  await expect(ten).toHaveAttribute('aria-checked', 'false')
  await expect(p.getByTestId('quantity-line')).toHaveText(
    '5 atendimentos por 300,00 € = 60,00 € cada',
  )
  await expect(p.getByTestId('discount-line').first()).toHaveText('−50,00 € (14%)')

  // ⓘ abre a explicação ao clicar.
  await p.getByRole('button', { name: pb.explainLabel }).first().click()
  await expect(page.getByTestId('price-explain')).toContainText(pb.explain)
  await page.keyboard.press('Escape')

  // Mudar a quantidade à mão desmarca o pack e cai nas faixas.
  await p.getByRole('button', { name: s.quantityPlus, exact: true }).click()
  await expect(five).toHaveAttribute('aria-checked', 'false')
  await expect(p.getByText(s.packs.outsidePack)).toBeVisible()
  await expect(p.getByTestId('quantity-line')).toHaveText(
    '6 atendimentos por 390,00 € = 65,00 € cada',
  )

  // Voltar ao pack de 10 e registrar.
  await ten.click()
  await expect(p.getByTestId('quantity-line')).toHaveText(
    '10 atendimentos por 550,00 € = 55,00 € cada',
  )
  await p.getByRole('button', { name: /^Registar 550,00\s€$/ }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  const rows = await db<{ quantity: number; total_cents: string; sessions: number }>(
    `select s.quantity, s.total_cents, p.sessions
       from public.sales s join public.service_packs p on p.id = s.service_pack_id
      where s.organization_id = $1`,
    [ORG],
  )
  expect(rows).toEqual([{ quantity: 10, total_cents: '55000', sessions: 10 }])
})

test('ⓘ do desconto abre ao toque no celular (390 px)', async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })
  const page = await context.newPage()
  await login(page)
  const p = await openNewSale(page, 'Maria Pack Teste')
  await p.getByRole('button', { name: pb.explainLabel }).first().tap()
  await expect(page.getByTestId('price-explain')).toBeVisible()
  const box = await page.getByTestId('price-explain').boundingBox()
  expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true)
  await context.close()
})

async function openSchedule(page: Page, patient: string) {
  await page.goto('/agenda?v=day&d=2027-03-15')
  await page.getByRole('button', { name: sc.button, exact: true }).click()
  const p = top(page)
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill(patient.split(' ')[0])
  await p.getByRole('button', { name: new RegExp(patient) }).click()
  await p.getByLabel(sc.service, { exact: true }).selectOption({ label: 'Pilates 10' })
  await p.getByLabel(sc.when.professional, { exact: true }).selectOption({ label: 'Dr. Paulo' })
  await p.getByLabel(sc.when.date, { exact: true }).fill('2027-03-15')
  await p.getByLabel(sc.when.start, { exact: true }).fill('10:00')
  return p
}

test('Agendar serviço só de pacote sem venda: aviso, "Vender pacote" e volta com a venda sugerida', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const p = await openSchedule(page, 'Rita Agenda Pack')
  const charge = p.getByTestId('schedule-charge')
  await expect(charge).toContainText(sc.charge.noPackage.replace('{service}', 'Pilates 10'))
  await expect(charge).toContainText(sc.charge.howTo)
  // Sem avulso: só Cortesia e Cobrança a definir.
  await expect(charge.getByRole('radio', { name: sc.charge.single })).toHaveCount(0)
  await expect(charge.getByRole('radio', { name: sc.charge.pending })).toBeVisible()

  await charge.getByRole('button', { name: sc.charge.sellPackage, exact: true }).click()
  const sale = top(page)
  await expect(sale.getByText('Rita Agenda Pack')).toBeVisible()
  await expect(sale.getByLabel(s.service, { exact: true })).toHaveValue(PILATES)
  await sale.getByRole('button', { name: /^Registar 300,00\s€$/ }).click()

  // De volta ao Agendar, a venda nova vem sugerida e marcada.
  const back = top(page).getByTestId('schedule-charge')
  await expect(back.getByText(sc.charge.suggested)).toBeVisible()
  await expect(back).not.toContainText(sc.charge.noPackage.replace('{service}', 'Pilates 10'))
})

test('Cobrança a definir: grava sem lançamento e resolve-se no painel com "Usar em um pacote"', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await db(
    `insert into public.patients (organization_id, full_name, phone_e164)
     values ($1, 'Lia Definir Teste', '+351912110003')`,
    [ORG],
  )
  const p = await openSchedule(page, 'Lia Definir Teste')
  await p.getByTestId('schedule-charge').getByRole('radio', { name: sc.charge.pending }).click()
  await p.getByRole('button', { name: sc.submit, exact: true }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  const created = await db<{ id: string; charge_kind: string }>(
    `select a.id, a.charge_kind from public.appointments a join public.patients pt on pt.id = a.patient_id
      where a.organization_id = $1 and pt.full_name = 'Lia Definir Teste'`,
    [ORG],
  )
  expect(created).toMatchObject([{ charge_kind: 'pending' }])
  expect(
    await db('select 1 from public.finance_entries where appointment_id = $1', [created[0].id]),
  ).toEqual([])

  // Uma venda para resolver, por SQL.
  await db(
    `insert into public.sales (organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, sold_on,
       client_request_id)
     select $1, a.patient_id, $2, 'package', 5, 35000, 5000, 30000, 6000, 'per_session',
            '2027-03-01', gen_random_uuid()
       from public.appointments a where a.id = $3`,
    [ORG, PILATES, created[0].id],
  )

  await page.goto('/agenda?v=day&d=2027-03-15')
  const side = page.getByTestId('side-panel')
  await expect(async () => {
    if ((await side.count()) === 0) {
      await page
        .getByTestId('appointment-card')
        .filter({ hasText: 'Lia Definir Teste' })
        .getByRole('button')
        .click({ timeout: 2000 })
    }
    await expect(side).toBeVisible({ timeout: 2000 })
  }).toPass()
  await expect(page.getByTestId('appointment-charge')).toContainText(ptPT.agenda.charge.pending)
  await page
    .getByTestId('appointment-panel')
    .getByRole('button', { name: new RegExp(ap.usePackage) })
    .click()
  await top(page)
    .getByRole('radio', { name: /restam 5 de 5/ })
    .click()
  await top(page).getByRole('button', { name: ap.package.submit, exact: true }).click()
  await expect(page.getByTestId('appointment-charge')).toContainText(ptPT.agenda.charge.package)
  expect(
    await db<{ charge_kind: string }>('select charge_kind from public.appointments where id = $1', [
      created[0].id,
    ]),
  ).toEqual([{ charge_kind: 'package' }])
})

test('número do seguro gravado na edição aparece na ficha', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto(`/pacientes/${PATIENT}?editar=1`)
  const f = ptPT.patients.form.fields
  const form = page.getByTestId('patient-form')
  await form.getByLabel(f.insurance, { exact: true }).selectOption({ label: 'Seguro E2E' })
  await form.getByLabel(f.insuranceNumber, { exact: true }).fill('123456789')
  await page.getByRole('button', { name: ptPT.patients.record.save, exact: true }).click()
  // Gravou quando o banco tem o número (a página com ?editar=1 pode reabrir o formulário).
  await expect
    .poll(
      async () =>
        (
          await db<{ n: string | null }>(
            'select insurance_number as n from public.patients where id = $1',
            [PATIENT],
          )
        )[0]?.n,
      { timeout: 20_000 },
    )
    .toBe('123456789')
  await page.goto(`/pacientes/${PATIENT}`)
  await expect(page.getByText('Seguro E2E · N.º 123456789')).toBeVisible()
  expect(
    await db<{ insurance_number: string }>(
      'select insurance_number from public.patients where id = $1',
      [PATIENT],
    ),
  ).toEqual([{ insurance_number: '123456789' }])
})
