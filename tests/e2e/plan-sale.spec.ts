// Tarefa 1.42 (PR 1) contra o Supabase LOCAL com o seed (ver login.spec.ts): venda de plano de
// 3 meses aberta pelo Agendar, com um feriado no período (a sessão fica para depois, sem marcação
// em dobro, com o texto de quantas ficaram e "Ver todas"), e "Renovar plano" abrindo a Nova
// venda preenchida. Só roda no CI (regra de 07/12); dados por SQL numa clínica própria.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const s = ptPT.sales.panel
const sc = ptPT.agenda.schedule
const ORG = '1a42a000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a42a000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-plano',
  orgName: 'Clínica E2E Plano',
  email: 'plano-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '1a42a000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'plano-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const PLANO = '1a42a000-0000-4000-8000-0000000000e1'
const PATIENT = '1a42a000-0000-4000-8000-0000000000f1'
// Segunda-feira 15/03/2027 + 3 meses = até 14/06/2027. Segunda 12/04 é feriado da clínica.
const START = '2027-03-15'
const HOLIDAY = '2027-04-12'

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
    `insert into public.business_hours (organization_id, weekday, is_open, opens_at, closes_at)
     select $1, d, d <= 5, case when d <= 5 then '08:00'::time end, case when d <= 5 then '19:00'::time end
       from generate_series(1, 7) d
     on conflict (organization_id, weekday) do update
       set is_open = excluded.is_open, opens_at = excluded.opens_at, closes_at = excluded.closes_at`,
    [ORG],
  )
  await db(
    `insert into public.clinic_holidays (organization_id, kind, name, month, day)
     values ($1, 'custom', 'Feriado E2E', 4, 12)`,
    [ORG],
  )
  // Plano mensal só de plano: 2 por semana; 1 mês a 200 € e 3 meses a 180 € por mês.
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, sells_plan, plan_sessions_per_week)
     values ($1, $2, 'Pilates mensal', 60, false, false, true, 2)`,
    [PLANO, ORG],
  )
  await db(
    `insert into public.service_plan_terms (organization_id, service_id, months, monthly_price_cents)
     values ($1, $2, 1, 20000), ($1, $2, 3, 18000)`,
    [ORG, PLANO],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Maria Plano Teste', '+351912420001')`,
    [PATIENT, ORG],
  )
})
test.afterAll(cleanup)

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
}

const top = (page: Page) => page.getByTestId('side-panel').last()

test('plano de 3 meses pelo Agendar: pula o feriado, diz quantas ficaram, "Ver todas" e sem marcação em dobro', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto(`/agenda?v=day&d=${START}`)
  await page.getByRole('button', { name: sc.button, exact: true }).click()
  const agendar = top(page)
  await agendar.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Maria')
  await agendar.getByRole('button', { name: /Maria Plano Teste/ }).click()
  await agendar.getByLabel(sc.service, { exact: true }).selectOption({ label: 'Pilates mensal' })
  await agendar
    .getByLabel(sc.when.professional, { exact: true })
    .selectOption({ label: 'Dr. Paulo' })
  await agendar.getByLabel(sc.when.date, { exact: true }).fill(START)
  await agendar.getByLabel(sc.when.start, { exact: true }).fill('10:00')

  // Serviço só de plano, sem venda: o Agendar oferece vender.
  await agendar
    .getByTestId('schedule-charge')
    .getByRole('button', { name: sc.charge.sellPackage, exact: true })
    .click()
  const venda = top(page)
  await expect(venda.getByText('Maria Plano Teste')).toBeVisible()
  await venda.getByRole('radio', { name: /3 meses/ }).click()
  await expect(venda.getByLabel(s.startDate, { exact: true })).toHaveValue(START)
  // Sem campo de desconto no plano.
  await expect(venda.getByLabel(/^Desconto \(/)).toHaveCount(0)

  // Agendar agora: o horário do Agendar (segunda 10:00) é o 1º horário fixo; mais a quarta.
  await venda.getByRole('radio', { name: s.now, exact: true }).click()
  const rules = venda.getByTestId('sale-rule')
  await expect(rules).toHaveCount(1)
  await expect(rules.first().getByLabel(s.weekday, { exact: true })).toHaveValue('1')
  await expect(rules.first().getByLabel(s.time, { exact: true })).toHaveValue('10:00')
  await venda.getByRole('button', { name: s.addRule, exact: true }).click()
  await rules.nth(1).getByLabel(s.weekday, { exact: true }).selectOption('3')
  await expect(rules.nth(1).getByLabel(s.professional, { exact: true })).not.toHaveValue('')
  // Plano de 2 por semana: não cabe um 3º horário fixo.
  await expect(venda.getByRole('button', { name: s.addRule, exact: true })).toHaveCount(0)

  // 15/03 a 14/06/2027: 14 segundas e 13 quartas = 27 sessões; a de 12/04 (feriado) fica para depois.
  const closed = venda.getByTestId('slots-closed')
  await expect(closed).toContainText('27')
  await expect(closed).toContainText('26 marcadas')
  const slots = venda.getByTestId('sale-slot')
  await expect(slots).toHaveCount(20)
  await venda.getByRole('button', { name: s.slotsShowAll.replace('{count}', '26') }).click()
  await expect(slots).toHaveCount(26)
  const days = await slots
    .locator('input[type="date"]')
    .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value))
  expect(days).not.toContain(HOLIDAY)
  expect(days[0]).toBe(START)

  await venda.getByRole('button', { name: /^Registar/ }).click()
  // O Agendar fecha sem marcar de novo e diz quantas marcações a venda criou.
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  await expect(page.getByTestId('appointment-created')).toContainText('26')

  const rows = await db<{ day: string; n: string }>(
    `select (a.starts_at at time zone 'Europe/Lisbon')::date::text as day, count(*)::text as n
       from public.appointments a where a.organization_id = $1 and a.patient_id = $2
      group by 1 order by 1`,
    [ORG, PATIENT],
  )
  expect(rows).toHaveLength(26)
  expect(rows.every((r) => r.n === '1')).toBe(true)
  expect(rows.map((r) => r.day)).not.toContain(HOLIDAY)
  const sold = await db<{ quantity: number; total_cents: string; period_end: string }>(
    `select quantity, total_cents::text, period_end::text from public.sales where organization_id = $1`,
    [ORG],
  )
  expect(sold).toEqual([{ quantity: 27, total_cents: '54000', period_end: '2027-06-14' }])
})

test('Renovar plano abre a Nova venda no plano, com a mesma duração e início no dia seguinte', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/vendas')
  await page.getByTestId('sale-row').first().click()
  await page.getByTestId('renew-plan').click()
  // A Nova venda abre por cima do painel da venda (as opções vêm do servidor ao clicar).
  await expect(page.getByTestId('side-panel')).toHaveCount(2, { timeout: 30_000 })
  // O painel novo é o que tem o campo Serviço (a ordem no DOM não é garantida).
  const nova = page
    .getByTestId('side-panel')
    .filter({ has: page.getByLabel(s.service, { exact: true }) })
  await expect(nova.getByText('Maria Plano Teste', { exact: true })).toBeVisible()
  await expect(nova.getByLabel(s.service, { exact: true })).toHaveValue(PLANO)
  await expect(nova.getByRole('radio', { name: /3 meses/ })).toHaveAttribute('aria-checked', 'true')
  await expect(nova.getByLabel(s.startDate, { exact: true })).toHaveValue('2027-06-15')
})

for (const width of [390, 440]) {
  test(`painel da venda de plano: rodapé inteiro dentro da tela em ${width} px (1.47)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    // A venda do 1.º teste não deixou parcela a receber: sem ela o rodapé não tem o "Registar".
    await db(
      `insert into public.finance_entries
         (organization_id, kind, description, amount_cents, due_date, category_id, patient_id, sale_id)
       select s.organization_id, 'income', 'Parcela E2E 1.47', 18000, '2027-06-20',
              (select id from public.finance_categories
                where organization_id = s.organization_id and kind = 'income' limit 1),
              s.patient_id, s.id
         from public.sales s
        where s.organization_id = $1
          and not exists (select 1 from public.finance_entries f where f.sale_id = s.id)`,
      [ORG],
    )
    await login(page)
    await page.goto('/vendas')
    await page.getByTestId('sale-row').first().click()
    const panel = top(page)
    await expect(panel.getByTestId('renew-plan')).toBeVisible()
    await expect(panel.getByRole('button', { name: /^Registar/ })).toBeVisible()
    await expect(
      panel.getByRole('button', { name: ptPT.sales.list.panel.schedule, exact: true }),
    ).toBeVisible()
    const buttons = panel.locator('[data-slot="sheet-footer"] button')
    const count = await buttons.count()
    expect(count).toBeGreaterThanOrEqual(4) // Fechar, Renovar plano, Marcar, Registar
    for (let i = 0; i < count; i++) {
      const box = await buttons.nth(i).boundingBox()
      const name = (await buttons.nth(i).innerText()).trim()
      expect(box, name).not.toBeNull()
      expect(box!.x, name).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width, name).toBeLessThanOrEqual(width)
      expect(box!.height, name).toBeGreaterThanOrEqual(44)
    }
  })
}
