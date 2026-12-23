// 1.48 (ORDENS 43 e 45): horário bloqueado, fora do horário e dia fechado recusam em todas as
// portas (marcar, editar, arrastar, "desta e das seguintes", Nova venda), sem "mesmo assim".
// Clínica própria, março de 2027 (Lisboa = UTC até 28/03). Segunda 15/03: bloqueio das 14:00 às
// 16:00; segunda 22/03: bloqueio das 10:00 às 11:00.
import { expect, test, type Page } from '@playwright/test'
import { Client } from 'pg'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db, DB_URL } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const PASSWORD = 'senha-dev-local-123'
const s = ptPT.agenda.schedule
const sale = ptPT.sales
const ORG = '1a480000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a480000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-recusa-horario',
  orgName: 'Clínica E2E Recusa de Horário',
  email: 'recusa-admin.e2e@teste.local',
  password: PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Recusa',
}
const PAULO = {
  userId: '1a480000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'recusa-paulo.e2e@teste.local',
  password: PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo Recusa',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '1a480000-0000-4000-8000-0000000000e1'
const PATIENT = '1a480000-0000-4000-8000-0000000000f1'
const PACKED = '1a480000-0000-4000-8000-0000000000f2'
const SALE = '1a480000-0000-4000-8000-0000000000c1'
const APPT = '1a480000-0000-4000-8000-0000000000b1'
const NAME = 'Joana Recusa'
const PACK_NAME = 'Rui Pacote Recusa'

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [PAULO.userId])
}

const block = (from: string, to: string) =>
  db(
    `insert into public.agenda_blocks (organization_id, professional_user_id, starts_at, ends_at)
     values ($1, $2, $3, $4)`,
    [ORG, PAULO.userId, from, to],
  )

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
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $3, $4, '+351912480001'), ($2, $3, $5, '+351912480002')`,
    [PATIENT, PACKED, ORG, NAME, PACK_NAME],
  )
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents)
     values ($1, $2, $3, $4, $5, '2027-03-15T09:00:00Z', 60, 'single', 15000)`,
    [APPT, ORG, PATIENT, SERVICE, PAULO.userId],
  )
  // Três sessões de um pacote nas segundas 01, 08 e 29/03 às 09:00.
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
       client_request_id, service_pack_id)
     values ($1, $2, $3, $4, 'package', 5, 65000, 0, 65000, 13000, 'upfront', gen_random_uuid(), $5)`,
    [SALE, ORG, PACKED, SERVICE, await addPack(ORG, SERVICE, 5, 65000)],
  )
  await db(
    `insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
       starts_at, duration_min, charge_kind, sale_id)
     select $1, $2, $3, $4, d::timestamptz, 60, 'package', $5
       from unnest(array['2027-03-01 09:00+00', '2027-03-08 09:00+00', '2027-03-29 08:00+00']) d`,
    [ORG, PACKED, SERVICE, PAULO.userId, SALE],
  )
  await block('2027-03-15T14:00:00Z', '2027-03-15T16:00:00Z')
  // Em 29/03 já vale o horário de verão: 14:00 local = 13:00 UTC.
  await block('2027-03-29T13:00:00Z', '2027-03-29T14:00:00Z')
})
test.afterAll(cleanup)

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

const panel = (page: Page) => page.getByTestId('side-panel')
const button = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true })

const startsOn = (day: string) =>
  db<{ hhmm: string }>(
    `select to_char(starts_at at time zone 'Europe/Lisbon', 'HH24:MI') as hhmm
       from public.appointments
      where organization_id = $1 and (starts_at at time zone 'Europe/Lisbon')::date = $2::date
      order by starts_at`,
    [ORG, day],
  ).then((rows) => rows.map((r) => r.hhmm))

async function openSchedule(page: Page, date: string, time: string) {
  await page.goto(`/agenda?v=day&d=${date}`)
  await page.getByRole('button', { name: s.button, exact: true }).click()
  const p = panel(page)
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Joana')
  await p.getByRole('button', { name: new RegExp(NAME) }).click()
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Fisioterapia' })
  await p.getByRole('radio', { name: s.charge.courtesy }).click()
  await p.getByLabel(s.when.professional, { exact: true }).selectOption(PAULO.userId)
  await p.getByLabel(s.when.date, { exact: true }).fill(date)
  await p.getByLabel(s.when.start, { exact: true }).fill(time)
}

test('marcar: bloqueio criado depois de a tela abrir recusa e mostra o motivo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await openSchedule(page, '2027-03-22', '10:00')
  await block('2027-03-22T10:00:00Z', '2027-03-22T11:00:00Z')
  await button(page, s.submit).click()
  await expect(panel(page).getByTestId('schedule-issues')).toContainText(s.issues.blocked)
  await expect(button(page, s.submitAnyway)).toHaveCount(0)
  await expect(button(page, s.submit)).toBeDisabled()
  expect(await startsOn('2027-03-22')).toEqual([])
})

test('marcar no celular (390 px): sábado fechado recusa, sem rolagem lateral', async ({ page }) => {
  // Entra no computador (no celular o nome da clínica fica fora da tela) e só então estreita.
  await login(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await openSchedule(page, '2027-03-20', '10:00')
  await button(page, s.submit).click()
  await expect(panel(page).getByTestId('schedule-issues')).toContainText(s.issues.clinic_closed)
  await expect(button(page, s.submitAnyway)).toHaveCount(0)
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(overflow).toBe(false)
  expect(await startsOn('2027-03-20')).toEqual([])
})

test('editar: mudar a hora para o bloqueio recusa, sem "Guardar mesmo assim"', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-15')
  await page.getByTestId('appointment-card').filter({ hasText: NAME }).getByRole('button').click()
  await page.getByRole('button', { name: ptPT.agenda.panel.edit, exact: true }).click()
  await panel(page).getByLabel(s.when.start, { exact: true }).fill('14:30')
  await button(page, ptPT.agenda.panel.editForm.save).click()
  await expect(panel(page).getByTestId('schedule-issues')).toContainText(s.issues.blocked)
  await expect(button(page, ptPT.agenda.panel.editForm.saveAnyway)).toHaveCount(0)
  expect(await startsOn('2027-03-15')).toEqual(['09:00'])
})

test('arrastar para o bloqueio: a janela diz o motivo e não deixa confirmar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1400 })
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-15')
  const card = page.getByTestId('appointment-card').filter({ hasText: NAME })
  const box = (await card.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + 12
  // 64 px por hora: das 09:00 para as 14:00.
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 8, y + 8, { steps: 4 })
  await page.mouse.move(x, y + 5 * 64, { steps: 12 })
  await page.mouse.up()
  await expect(page.getByTestId('agenda-move-issues')).toContainText(s.issues.blocked)
  await expect(page.getByRole('heading', { name: ptPT.agenda.move.refusedTitle })).toBeVisible()
  await expect(
    page.getByRole('button', { name: ptPT.agenda.move.confirm, exact: true }),
  ).toHaveCount(0)
  expect(await startsOn('2027-03-15')).toEqual(['09:00'])
})

test('desta e das seguintes: diz a data que não cabe e não grava nenhuma', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-01')
  await page
    .getByTestId('appointment-card')
    .filter({ hasText: PACK_NAME })
    .getByRole('button')
    .click()
  await page.getByTestId('appointment-more-actions').click()
  await page.getByTestId('follow-shift').click()
  const dialog = page.locator('[role="dialog"][data-confirm]').last()
  await dialog.getByTestId('follow-time').fill('14:00')
  await expect(dialog.getByTestId('follow-refused')).toContainText(/29.*2027/)
  await expect(
    dialog.getByRole('button', { name: ptPT.agenda.bulk.shiftAction, exact: true }),
  ).toBeDisabled()
  expect(await startsOn('2027-03-01')).toEqual(['09:00'])
  expect(await startsOn('2027-03-08')).toEqual(['09:00'])
})

test('Nova venda: horário bloqueado não vende; trocada a hora, vende', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/vendas')
  await page.getByRole('button', { name: sale.new, exact: true }).first().click()
  const p = panel(page)
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Joana')
  await p.getByRole('button', { name: new RegExp(NAME) }).click()
  await p.getByLabel(sale.panel.service, { exact: true }).selectOption({ label: 'Fisioterapia' })
  await p.getByRole('radio', { name: sale.panel.now, exact: true }).click()
  await p.getByLabel(sale.panel.weekday, { exact: true }).selectOption('1')
  await p.getByLabel(sale.panel.time, { exact: true }).fill('19:00')
  await p.getByLabel(sale.panel.professional, { exact: true }).selectOption(PAULO.userId)
  await expect(p.getByTestId('sale-slot').first()).toContainText(sale.panel.issues.outside_hours)
  const register = p.getByRole('button', { name: /^Registar / })
  await expect(register).toBeDisabled()
  await p.getByLabel(sale.panel.time, { exact: true }).fill('11:00')
  await expect(register).toBeEnabled()
})

test('duas sessões do banco: bloquear e marcar no mesmo instante, só um vê o horário livre', async () => {
  const [first, second] = [
    new Client({ connectionString: DB_URL }),
    new Client({ connectionString: DB_URL }),
  ]
  await Promise.all([first.connect(), second.connect()])
  try {
    await first.query('begin')
    await first.query(
      `insert into public.agenda_blocks (organization_id, professional_user_id, starts_at, ends_at)
       values ($1, $2, '2027-03-23T10:00:00Z', '2027-03-23T11:00:00Z')`,
      [ORG, PAULO.userId],
    )
    // A marcação espera o bloqueio terminar e então o enxerga.
    const booking = second
      .query(
        `insert into public.appointments (organization_id, patient_id, service_id,
           professional_user_id, starts_at, duration_min, charge_kind, price_cents)
         values ($1, $2, $3, $4, '2027-03-23T10:00:00Z', 60, 'single', 15000)`,
        [ORG, PATIENT, SERVICE, PAULO.userId],
      )
      .then(
        () => 'gravou',
        (error: Error) => error.message,
      )
    await new Promise((resolve) => setTimeout(resolve, 500))
    await first.query('commit')
    expect(await booking).toBe('slot_blocked')
    expect(await startsOn('2027-03-23')).toEqual([])
  } finally {
    await Promise.all([first.end(), second.end()])
  }
})
