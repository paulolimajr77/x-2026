// Tarefa 1.10d contra o Supabase LOCAL com o seed (ver login.spec.ts): serviço por profissional.
// "Fisio" é feito pela Ana (preço do serviço; pack de 5 = 300 €) e pelo Rui (avulso 120 €; pack de
// 5 = 500 €); a Bia não faz. Editor do serviço, Agendar só com quem faz, Nova venda com o valor do
// profissional, sessão de pacote preso com o profissional fixo, troca de profissional com
// justificativa e histórico, e quem não tem a permissão não vê a troca. Clínica própria; dados
// por SQL.
import { expect, test, type Locator, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
// Servidor de desenvolvimento frio compila cada tela na primeira visita (lição de 07/12).
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const s = ptPT.sales.panel
const sl = ptPT.sales.list
const cp = ptPT.sales.changeProfessional
const sc = ptPT.agenda.schedule
const sv = ptPT.services
const ORG = '1a10d000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a10d000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-servico-profissional',
  orgName: 'Clínica E2E Serviço por profissional',
  email: 'svcprof-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Fisio',
}
const person = (n: string, fullName: string, role = 'Profissional') => ({
  userId: `1a10d000-0000-4000-8000-00000000000${n}`,
  orgId: ORG,
  email: `svcprof-${n}.e2e@teste.local`,
  password: DEV_PASSWORD,
  role,
  fullName,
})
const ANA = { ...person('2', 'Ana Costa'), collaboratorType: 'health_professional' as const }
const RUI = { ...person('3', 'Rui Lima'), collaboratorType: 'health_professional' as const }
const BIA = { ...person('4', 'Bia Souto'), collaboratorType: 'health_professional' as const }
const VERA = person('5', 'Vera Vendas', 'Só vendas')
const FISIO = '1a10d000-0000-4000-8000-0000000000e1'
const PACK5 = '1a10d000-0000-4000-8000-0000000000d5'
const PATIENT = '1a10d000-0000-4000-8000-0000000000f1'

async function cleanup() {
  await removeTempMember(ADMIN)
  for (const p of [ANA, RUI, BIA, VERA])
    await db('delete from auth.users where id = $1', [p.userId])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  for (const p of [ANA, RUI, BIA]) await addTempPerson(p)
  // "Só vendas": vê a venda e os valores, sem trocar o profissional.
  await db(
    `with r as (insert into public.roles (organization_id, name) values ($1, 'Só vendas') returning id)
     insert into public.role_permissions (role_id, organization_id, permission_key)
     select r.id, $1, k from r, unnest(array['sales.view', 'sales.finance_view']) k`,
    [ORG],
  )
  await addTempPerson(VERA)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents)
     values ($1, $2, 'Fisio', 30, true, true, 6000)`,
    [FISIO, ORG],
  )
  await db(
    `insert into public.service_packs (id, organization_id, service_id, sessions, total_cents)
     values ($1, $2, $3, 5, 30000)`,
    [PACK5, ORG, FISIO],
  )
  await db(
    `insert into public.service_professionals (organization_id, service_id, user_id, single_price_cents)
     values ($1, $2, $3, null), ($1, $2, $4, 12000)`,
    [ORG, FISIO, ANA.userId, RUI.userId],
  )
  await db(
    `insert into public.service_pack_prices (organization_id, pack_id, user_id, total_cents)
     values ($1, $2, $3, 30000), ($1, $2, $4, 50000)`,
    [ORG, PACK5, ANA.userId, RUI.userId],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Maria Fisio Teste', '+351912100001')`,
    [PATIENT, ORG],
  )
})
test.afterAll(cleanup)

async function login(page: Page, email = ADMIN.email) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
}

const top = (page: Page) => page.getByTestId('side-panel').last()
// Ações do painel da venda no menu "…" (1.29).
async function openMenu(page: Page, item: string) {
  await page.getByTestId('sale-panel').getByRole('button', { name: ptPT.shell.moreActions }).click()
  await page.getByRole('menuitem').filter({ hasText: item }).click()
}
// Valor de uma linha do painel da venda (dt = rótulo, dd = valor). O nome do profissional
// também pode aparecer em "Responsável pela venda", por isso o teste mira a linha certa.
const saleRow = (panel: Locator, label: string) =>
  panel
    .locator('dl > div')
    .filter({ has: panel.page().locator('dt').getByText(label, { exact: true }) })
    .locator('dd')

async function optionLabels(select: ReturnType<Page['getByLabel']>) {
  return (await select.locator('option').allTextContents()).map((t) => t.trim())
}

test('editor do serviço: passo Profissionais com quem faz e o preço de cada um', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/configuracoes/servicos')
  await page.getByRole('button', { name: sv.rowEditNamed.replace('{name}', 'Fisio') }).click()
  const dialog = page.getByTestId('service-dialog')
  await dialog.getByRole('tab', { name: sv.edit.tabs.professionals }).click()
  const step = dialog.getByTestId('service-professionals')
  const does = (name: string) =>
    step.getByRole('checkbox', { name: sv.fields.professionals.does.replace('{name}', name) })
  await expect(does('Ana Costa')).toBeChecked()
  await expect(does('Rui Lima')).toBeChecked()
  await expect(does('Bia Souto')).not.toBeChecked()
  await expect(
    step
      .getByTestId(`service-professional-${RUI.userId}`)
      .getByLabel(sv.fields.professionals.single),
  ).toHaveValue('120,00')
})

test('Agendar oferece só quem faz o serviço, com o preço avulso de cada um', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-15')
  await page.getByRole('button', { name: sc.button, exact: true }).click()
  const p = top(page)
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Maria')
  await p.getByRole('button', { name: /Maria Fisio Teste/ }).click()
  await p.getByLabel(sc.service, { exact: true }).selectOption({ label: 'Fisio' })
  const professional = p.getByLabel(sc.when.professional, { exact: true })
  const labels = await optionLabels(professional)
  expect(labels).toContain('Ana Costa')
  expect(labels).toContain('Rui Lima')
  expect(labels).not.toContain('Bia Souto')
  await professional.selectOption({ label: 'Rui Lima' })
  await p.getByTestId('schedule-charge').getByRole('radio', { name: sc.charge.single }).click()
  // 1.32-I: o preço avulso do profissional aparece só para leitura.
  await expect(p.getByTestId('schedule-price-value')).toHaveText('120,00 €')
})

test('Nova venda com o Rui mostra 500 € e a sessão do pacote não deixa escolher a Ana', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/vendas')
  await page.getByRole('button', { name: ptPT.sales.new, exact: true }).first().click()
  const p = top(page)
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Maria')
  await p.getByRole('button', { name: /Maria Fisio Teste/ }).click()
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Fisio' })
  await p.getByLabel(s.saleProfessional, { exact: true }).selectOption({ label: 'Rui Lima' })
  const pack = p.getByRole('radio', {
    name: s.packs.option.replace('{sessions}', '5').replace('{total}', '500,00 €'),
  })
  await expect(pack).toHaveAttribute('aria-checked', 'true')
  await expect(p.getByTestId('sale-summary-professional')).toHaveText(
    s.summaryProfessional.replace('{name}', 'Rui Lima'),
  )
  await p.getByRole('button', { name: /^Registar 500,00\s€$/ }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  const sales = await db<{ professional_user_id: string; total_cents: string }>(
    'select professional_user_id, total_cents from public.sales where organization_id = $1',
    [ORG],
  )
  expect(sales).toEqual([{ professional_user_id: RUI.userId, total_cents: '50000' }])

  // No Agendar a venda vem sugerida e o profissional fica preso ao Rui.
  await page.goto('/agenda?v=day&d=2027-03-16')
  await page.getByRole('button', { name: sc.button, exact: true }).click()
  const a = top(page)
  await a.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Maria')
  await a.getByRole('button', { name: /Maria Fisio Teste/ }).click()
  await a.getByLabel(sc.service, { exact: true }).selectOption({ label: 'Fisio' })
  await expect(a.getByText(sc.charge.suggested)).toBeVisible()
  const professional = a.getByLabel(sc.when.professional, { exact: true })
  await expect(professional).toBeDisabled()
  await expect(professional).toHaveValue(RUI.userId)
  await expect(a.getByText(sc.boundProfessional.replace('{name}', 'Rui Lima'))).toBeVisible()
})

test('Administrador troca o profissional com justificativa e valor novo; o painel mostra o ajuste', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/vendas')
  await page.getByRole('button', { name: sl.table.openSale.replace('{service}', 'Fisio') }).click()
  const panel = page.getByTestId('sale-panel')
  await panel.getByRole('tab', { name: sl.panel.tabs.summary }).click()
  await expect(saleRow(panel, sl.panel.professional)).toHaveText('Rui Lima')
  await openMenu(page, sl.panel.changeProfessional)
  const dialog = page.getByTestId('change-professional-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel(cp.to)).toHaveValue(ANA.userId)
  // Nenhuma sessão usada: o sugerido é o pack da Ana inteiro.
  await expect(dialog.getByLabel(cp.total)).toHaveValue('300,00')
  // Sem justificativa não grava.
  await dialog.getByRole('button', { name: cp.confirm, exact: true }).click()
  await expect(dialog.getByText(ptPT.sales.errors.reasonRequired)).toBeVisible()
  await dialog.getByLabel(cp.reason).fill('Férias do Rui')
  await dialog.getByRole('button', { name: cp.confirm, exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(panel.getByText(sl.panel.professionalChanged)).toBeVisible()
  await panel.getByRole('tab', { name: sl.panel.tabs.summary }).click()
  await expect(saleRow(panel, sl.panel.professional)).toHaveText('Ana Costa')
  await panel.getByRole('tab', { name: sl.panel.tabs.history }).click()
  const adjustments = panel.getByTestId('sale-adjustments')
  await expect(adjustments).toContainText(
    sl.panel.adjustmentProfessional.replace('{from}', 'Rui Lima').replace('{to}', 'Ana Costa'),
  )
  await expect(adjustments).toContainText('Férias do Rui')
  const rows = await db<{ professional_user_id: string; total_cents: string }>(
    'select professional_user_id, total_cents from public.sales where organization_id = $1',
    [ORG],
  )
  expect(rows).toEqual([{ professional_user_id: ANA.userId, total_cents: '30000' }])
})

test('quem não tem a permissão não vê "Trocar profissional"', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, VERA.email)
  await page.goto('/vendas')
  await page.getByRole('button', { name: sl.table.openSale.replace('{service}', 'Fisio') }).click()
  const panel = page.getByTestId('sale-panel')
  await panel.getByRole('tab', { name: sl.panel.tabs.summary }).click()
  await expect(saleRow(panel, sl.panel.professional)).toHaveText('Ana Costa')
  await panel.getByRole('button', { name: ptPT.shell.moreActions }).click()
  await expect(page.getByRole('menuitem').filter({ hasText: sl.panel.menu.print })).toBeVisible()
  await expect(
    page.getByRole('menuitem').filter({ hasText: sl.panel.changeProfessional }),
  ).toHaveCount(0)
})

test('janela da troca cabe no celular (390 px)', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  await login(page)
  await page.goto('/vendas')
  await page
    .getByRole('button', { name: sl.table.openSale.replace('{service}', 'Fisio') })
    .first()
    .click()
  await openMenu(page, sl.panel.changeProfessional)
  const dialog = page.getByTestId('change-professional-dialog')
  await expect(dialog).toBeVisible()
  const box = await dialog.boundingBox()
  expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true)
  const confirm = dialog.getByRole('button', { name: cp.confirm, exact: true })
  // A janela abre com zoom (95% → 100%): mede depois que a animação assenta.
  await expect
    .poll(async () => (await confirm.boundingBox())?.height ?? 0)
    .toBeGreaterThanOrEqual(44)
  await dialog.getByRole('button', { name: ptPT.shell.cancel, exact: true }).click()
  await context.close()
})
