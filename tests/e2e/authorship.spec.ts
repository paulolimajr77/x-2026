// Autoria e responsável automático (tarefa 1.46) contra o Supabase LOCAL (ver login.spec.ts).
// Clínica própria: a gestora agenda, vende e cadastra; os painéis, a lista de Vendas e a ficha do
// paciente mostram quem fez. Os textos novos ("Agendado por", "Vendido por"…) ainda não têm chave
// no i18n quando este teste é escrito: ficam em L, em pt-PT, e o programador os põe no i18n.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const PASSWORD = 'senha-dev-local-123'
const s = ptPT.sales
const sc = ptPT.agenda.schedule
const L = {
  bookedBy: 'Agendado por',
  soldBy: 'Vendido por',
  registered: /Venda regist\w+ por /,
}
const DAY = '2027-05-17'
const ORG = '19e46000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '19e46000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-autoria',
  orgName: 'Clínica E2E Autoria',
  email: 'autoria-admin.e2e@teste.local',
  password: PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '19e46000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'autoria-paulo.e2e@teste.local',
  password: PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '19e46000-0000-4000-8000-0000000000e1'
const PATIENT = '19e46000-0000-4000-8000-0000000000f1'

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
  await addPack(ORG, SERVICE, 5, 65000)
  // O paciente nasce "cadastrado pela Ana" (o gatilho só preenche o autor com sessão).
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164, created_by)
     values ($1, $2, 'Maria Autoria Teste', '+351912461001', $3)`,
    [PATIENT, ORG, ADMIN.userId],
  )
})
test.afterAll(cleanup)

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 30_000 })
}

const panel = (page: Page) => page.getByTestId('side-panel')
const owners = () =>
  db<{ sales_owner_user_id: string | null }>(
    'select sales_owner_user_id from public.sales where organization_id = $1 order by created_at',
    [ORG],
  )

/** Nova venda de pacote sem agendar; `owner` = rótulo a escolher no responsável (ou nada). */
async function sell(page: Page, owner?: string) {
  await page.goto('/vendas')
  await page.getByRole('button', { name: s.new, exact: true }).first().click()
  const p = panel(page)
  await expect(p).toBeVisible()
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Maria')
  await p.getByRole('button', { name: /Maria Autoria Teste/ }).click()
  await p.getByLabel(s.panel.service, { exact: true }).selectOption({ label: 'Fisioterapia' })
  await p.getByRole('radio', { name: s.panel.later, exact: true }).click()
  await p.getByRole('button', { name: s.panel.more, exact: true }).click()
  const select = p.getByLabel(s.panel.owner, { exact: true })
  // O campo abre com quem está logado.
  await expect(select).toHaveValue(ADMIN.userId)
  if (owner) await select.selectOption({ label: owner })
  await p.getByRole('button', { name: /^Registar / }).click()
  await expect(panel(page)).toBeHidden({ timeout: 20_000 })
}

test('agendar avulso: o painel mostra "Agendado por" e o responsável é quem agendou', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto(`/agenda?v=day&d=${DAY}`)
  await page.getByRole('button', { name: sc.button, exact: true }).click()
  const p = panel(page)
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Maria')
  await p.getByRole('button', { name: /Maria Autoria Teste/ }).click()
  await p.getByLabel(sc.service, { exact: true }).selectOption({ label: 'Fisioterapia' })
  await p.getByRole('radio', { name: sc.charge.single }).click()
  await p.getByLabel(sc.when.professional, { exact: true }).selectOption({ label: PAULO.fullName })
  await p.getByLabel(sc.when.date, { exact: true }).fill(DAY)
  await p.getByLabel(sc.when.start, { exact: true }).fill('10:00')
  await p.getByRole('button', { name: sc.submit, exact: true }).click()
  await expect(panel(page)).toBeHidden({ timeout: 20_000 })

  const side = panel(page)
  await expect(async () => {
    if ((await side.count()) === 0) {
      await page
        .getByTestId('appointment-card')
        .filter({ hasText: 'Maria' })
        .getByRole('button')
        .click({ timeout: 2000 })
    }
    await expect(side).toBeVisible({ timeout: 2000 })
  }).toPass()
  const booked = side.getByTestId('appointment-booked-by')
  await expect(booked.locator('xpath=ancestor::div[1]')).toContainText(L.bookedBy)
  await expect(booked).toContainText(ADMIN.fullName)
  await expect(booked).toContainText(' · ')
  await expect(booked).toContainText(/\d{2}:\d{2}/)
  // "Responsável" = quem agendou (a venda de origem não existe: avulso).
  const ownerRow = side.getByText(ptPT.agenda.panel.owner, { exact: true }).locator('xpath=..')
  await expect(ownerRow).toContainText(ADMIN.fullName)
})

test('nova venda abre com quem está logado; trocar grava a outra pessoa; "Sem responsável" grava nulo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await sell(page)
  await sell(page, PAULO.fullName)
  await sell(page, s.panel.noOwner)
  expect((await owners()).map((o) => o.sales_owner_user_id)).toEqual([
    ADMIN.userId,
    PAULO.userId,
    null,
  ])
  // A lista mostra as três vendas, todas registradas pela gestora.
  await page.goto('/vendas')
  await expect(page.getByTestId('sale-row')).toHaveCount(3)
})

test('painel da venda: "Vendido por" e, no Histórico, "Venda registrada por"', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/vendas')
  await page.getByTestId('sale-row').first().click()
  const p = panel(page)
  await expect(p).toBeVisible()
  const soldBy = p.getByTestId('sale-sold-by')
  await expect(soldBy).toContainText(L.soldBy)
  await expect(soldBy).toContainText(ADMIN.fullName)
  await expect(soldBy).toContainText(' · ')
  await p.getByRole('tab', { name: s.list.panel.tabs.history, exact: true }).click()
  const registered = p.getByTestId('sale-registered-by')
  await expect(registered).toContainText(L.registered)
  await expect(registered).toContainText(ADMIN.fullName)
  await expect(registered).toContainText(/\d{2}\/\d{2}/)
  await expect(p.getByText(s.list.panel.historyEmpty)).toHaveCount(0)
})

test('lista de Vendas: coluna "Registrado por" no computador e a mesma informação no celular', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/vendas')
  const cells = page.getByTestId('sale-registered-by-cell')
  await expect(cells).toHaveCount(3)
  await expect(cells.first()).toContainText(ADMIN.fullName)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/vendas')
  const cell = page.getByTestId('sale-registered-by-cell').first()
  await expect(cell).toBeVisible()
  await expect(cell).toContainText(ADMIN.fullName)
  // A tabela vira cartões: a célula leva o rótulo (data-label) e a página não rola de lado.
  await expect(cell).toHaveAttribute('data-label', /\S/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('ficha do paciente: "Registado por <nome> em <dia>"', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto(`/pacientes/${PATIENT}`)
  const by = page.getByTestId('record-facts').getByTestId('record-created-by')
  await expect(by).toBeVisible()
  await expect(by).toContainText('Registado por')
  await expect(by).toContainText(ADMIN.fullName)
  await expect(by).toContainText(/ em \d{2}\/\d{2}\/\d{4}/)
})
