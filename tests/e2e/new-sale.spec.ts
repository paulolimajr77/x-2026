// Nova venda de pacote (tarefa 1.19) contra o Supabase LOCAL com o seed (ver login.spec.ts).
// Clínica própria: o teste cria paciente, serviço e profissional por SQL. As datas dos
// atendimentos dependem de "hoje" (o pacote começa a contar de hoje), então a conferência olha
// o que o banco gravou e a semana do primeiro atendimento na agenda.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const s = ptPT.sales
const ORG = '19e19000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '19e19000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-vendas',
  orgName: 'Clínica E2E Vendas',
  email: 'vendas-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '19e19000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'vendas-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const JOANA = {
  ...PAULO,
  userId: '19e19000-0000-4000-8000-000000000003',
  email: 'vendas-joana.e2e@teste.local',
  fullName: 'Dra. Joana',
}
const SERVICE = '19e19000-0000-4000-8000-0000000000e1'
const SINGLE_ONLY = '19e19000-0000-4000-8000-0000000000e2'
const PATIENT = '19e19000-0000-4000-8000-0000000000f1'

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = any ($1::uuid[])', [[PAULO.userId, JOANA.userId]])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await addTempPerson(JOANA)
  // 1.33: pacote fechado. Pack de 5 sessões por 650,00 (as faixas antigas não valem mais).
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents, package_discount_enabled)
     values ($1, $2, 'Fisioterapia', 60, true, true, 15000, true)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.service_packs (organization_id, service_id, sessions, total_cents, sort)
     values ($1, $2, 5, 65000, 0)`,
    [ORG, SERVICE],
  )
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents) values ($1, $2, 'Consulta avulsa', 30, true, 8000)`,
    [SINGLE_ONLY, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Maria Venda Teste', '+351912191001')`,
    [PATIENT, ORG],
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

test('vender Fisioterapia x 5 parcelado em 3, marcando às segundas, grava venda, atendimentos e receitas', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto('/vendas')
  await expect(page.getByRole('heading', { name: s.title, exact: true })).toBeVisible()
  // Sem vendas no mês, a lista mostra o estado vazio do mês (1.20).
  await expect(page.getByText(s.list.empty.noSalesTitle.split('{month}')[0].trim())).toBeVisible()
  await page.getByRole('button', { name: s.new, exact: true }).first().click()
  await expect(panel(page)).toBeVisible()

  const p = panel(page)
  // Paciente pela busca.
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Maria')
  await p.getByRole('button', { name: /Maria Venda Teste/ }).click()
  // O serviço só avulso vem desabilitado, com o aviso.
  const service = p.getByLabel(s.panel.service, { exact: true })
  await expect(
    service.locator('option', { hasText: s.panel.singleOnly.replace('{name}', 'Consulta avulsa') }),
  ).toBeDisabled()
  await service.selectOption({ label: 'Fisioterapia' })

  // 1.33: só o pack cadastrado, já marcado; o total é o valor do pack e não há "Outra quantidade".
  await expect(
    p.getByRole('radio', {
      name: s.panel.packs.option.replace('{sessions}', '5').replace('{total}', '650,00 €'),
    }),
  ).toHaveAttribute('aria-checked', 'true')
  await expect(p.getByTestId('sale-total')).toHaveText(/650,00\s€/)

  // Agendar agora: segundas às 09:00 com o Dr. Paulo.
  await p.getByRole('radio', { name: s.panel.now, exact: true }).click()
  await p.getByLabel(s.panel.weekday, { exact: true }).selectOption('1')
  await p.getByLabel(s.panel.time, { exact: true }).fill('09:00')
  await p.getByLabel(s.panel.professional, { exact: true }).selectOption({ label: 'Dr. Paulo' })
  await expect(p.getByTestId('sale-slot')).toHaveCount(5)

  // Parcelado em 3.
  await p.getByRole('radio', { name: s.panel.modes.installments, exact: true }).click()
  await p.getByRole('button', { name: '3x', exact: true }).click()
  await expect(p.getByTestId('sale-installment')).toHaveCount(3)

  const save = p.getByRole('button', { name: /^Registar 650,00\s€$/ })
  await save.click()
  await expect(panel(page)).toBeHidden()
  await expect(page.getByText(s.registered)).toBeVisible()

  const sales = await db<{ id: string; total_cents: string; quantity: number; kind: string }>(
    'select id, total_cents, quantity, kind from public.sales where organization_id = $1',
    [ORG],
  )
  expect(sales).toHaveLength(1)
  expect(sales[0]).toMatchObject({ total_cents: '65000', quantity: 5, kind: 'package' })

  const entries = await db<{ amount_cents: string; kind: string }>(
    'select amount_cents, kind from public.finance_entries where organization_id = $1 order by due_date',
    [ORG],
  )
  expect(entries.map((e) => e.amount_cents)).toEqual(['21666', '21666', '21668'])
  expect(new Set(entries.map((e) => e.kind))).toEqual(new Set(['income']))

  const appointments = await db<{ day: string; hhmm: string; charge_kind: string }>(
    `select (starts_at at time zone 'Europe/Lisbon')::date::text as day,
            to_char(starts_at at time zone 'Europe/Lisbon', 'HH24:MI') as hhmm, charge_kind
       from public.appointments where organization_id = $1 and sale_id = $2 order by starts_at`,
    [ORG, sales[0].id],
  )
  expect(appointments).toHaveLength(5)
  expect(new Set(appointments.map((a) => a.charge_kind))).toEqual(new Set(['package']))
  expect(new Set(appointments.map((a) => a.hhmm))).toEqual(new Set(['09:00']))

  // A agenda mostra o atendimento "Pacote" na semana do primeiro; o financeiro, as 3 receitas.
  await page.goto(`/agenda?v=week&d=${appointments[0].day}`)
  await expect(
    page.getByTestId('appointment-card').filter({ hasText: ptPT.agenda.charge.package }).first(),
  ).toContainText('Maria Venda Teste')
  const firstDue = await db<{ month: string }>(
    `select to_char(min(due_date), 'YYYY-MM') as month from public.finance_entries where organization_id = $1`,
    [ORG],
  )
  await page.goto(`/financeiro/lancamentos?mes=${firstDue[0].month}`)
  await expect(page.getByTestId('column-income').getByTestId('finance-entry').first()).toBeVisible()
})

test('o "…" da ficha do paciente abre o painel com o paciente preenchido', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto('/pacientes')
  await page
    .getByTestId('patient-row')
    .filter({ hasText: 'Maria Venda Teste' })
    // Exato: o link do WhatsApp também leva o nome.
    .getByRole('link', { name: 'Maria Venda Teste', exact: true })
    .click()
  await page.getByRole('button', { name: ptPT.patients.record.more, exact: true }).click()
  const sale = page.getByTestId('record-action-sale')
  await expect(sale).toContainText(ptPT.patients.newSale)
  await sale.click()
  await expect(panel(page)).toBeVisible()
  // Paciente já preenchido.
  await expect(panel(page)).toContainText('Maria Venda Teste')
  await expect(panel(page).getByPlaceholder(ptPT.patients.picker.placeholder)).toHaveCount(0)
})

const salesCount = async () =>
  Number(
    (
      await db<{ n: string }>('select count(*) as n from public.sales where organization_id = $1', [
        ORG,
      ])
    )[0].n,
  )

async function openWithPackage(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto('/vendas')
  await page.getByRole('button', { name: s.new, exact: true }).first().click()
  const p = panel(page)
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Maria')
  await p.getByRole('button', { name: /Maria Venda Teste/ }).click()
  await p.getByLabel(s.panel.service, { exact: true }).selectOption({ label: 'Fisioterapia' })
  return p
}

test('"Agendar agora" sem escolher o profissional (2 profissionais) não vende', async ({
  page,
}) => {
  const before = await salesCount()
  const p = await openWithPackage(page)
  await p.getByRole('radio', { name: s.panel.now, exact: true }).click()
  await p.getByRole('button', { name: /^Registar / }).click()
  await expect(p.getByRole('alert').filter({ hasText: s.panel.pickProfessional })).toBeVisible()
  await expect(panel(page)).toBeVisible()
  expect(await salesCount()).toBe(before)
})

// 1.33: no pacote não existe campo de desconto (substitui "desconto apagado não é ignorado").
test('venda de pacote não tem campo nem botão de desconto', async ({ page }) => {
  const p = await openWithPackage(page)
  await expect(p.getByRole('button', { name: s.panel.changeDiscount, exact: true })).toHaveCount(0)
  await expect(p.getByLabel(/^Desconto \(/)).toHaveCount(0)
})
