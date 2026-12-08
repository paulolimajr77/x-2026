// Tarefas 1.10d e 1.33 parte 2 contra o Supabase LOCAL com o seed (ver login.spec.ts): quem faz o
// serviço, sem preço por profissional. "Fisio" (60 € avulso, pack de 5 = 300 €) é feito pela Ana e
// pelo Rui; a Bia não faz. Editor só com as caixas de marcar, Agendar só com quem faz e o preço do
// serviço, Nova venda sem "Profissional do pacote" (a venda não prende ninguém) e painel da venda
// sem "Trocar profissional". Ficam no banco sobras de preço do Rui (120 € e 500 €), que nenhuma
// tela pode usar. Clínica própria; dados por SQL.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
// Servidor de desenvolvimento frio compila cada tela na primeira visita (lição de 07/12).
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const s = ptPT.sales.panel
const sl = ptPT.sales.list
const sc = ptPT.agenda.schedule
const sv = ptPT.services
// Textos que SAEM da tela (as chaves deixam de existir no i18n, por isso literais).
const GONE = {
  saleProfessional: 'Profissional do pacote',
  changeProfessional: 'Trocar profissional',
}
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
const person = (n: string, fullName: string) => ({
  userId: `1a10d000-0000-4000-8000-00000000000${n}`,
  orgId: ORG,
  email: `svcprof-${n}.e2e@teste.local`,
  password: DEV_PASSWORD,
  role: 'Profissional',
  fullName,
  collaboratorType: 'health_professional' as const,
})
const ANA = person('2', 'Ana Costa')
const RUI = person('3', 'Rui Lima')
const BIA = person('4', 'Bia Souto')
const FISIO = '1a10d000-0000-4000-8000-0000000000e1'
const PACK5 = '1a10d000-0000-4000-8000-0000000000d5'
const PATIENT = '1a10d000-0000-4000-8000-0000000000f1'

async function cleanup() {
  await removeTempMember(ADMIN)
  for (const p of [ANA, RUI, BIA]) await db('delete from auth.users where id = $1', [p.userId])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  for (const p of [ANA, RUI, BIA]) await addTempPerson(p)
  // Clínica de Portugal: o editor só guarda com o IVA preenchido.
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents, vat_mode, vat_rate_bp)
     values ($1, $2, 'Fisio', 30, true, true, 6000, 'rate', 2300)`,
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
     values ($1, $2, $3, 50000)`,
    [ORG, PACK5, RUI.userId],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Maria Fisio Teste', '+351912100001')`,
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

async function optionLabels(select: ReturnType<Page['getByLabel']>) {
  return (await select.locator('option').allTextContents()).map((t) => t.trim())
}

async function openSchedule(page: Page, day: string) {
  await page.goto(`/agenda?v=day&d=${day}`)
  await page.getByRole('button', { name: sc.button, exact: true }).click()
  const p = top(page)
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Maria')
  await p.getByRole('button', { name: /Maria Fisio Teste/ }).click()
  await p.getByLabel(sc.service, { exact: true }).selectOption({ label: 'Fisio' })
  return p
}

async function openProfessionalsStep(page: Page) {
  await page.goto('/configuracoes/servicos')
  await page.getByRole('button', { name: sv.rowEditNamed.replace('{name}', 'Fisio') }).click()
  const dialog = page.getByTestId('service-dialog')
  await dialog.getByRole('tab', { name: sv.edit.tabs.professionals }).click()
  const step = dialog.getByTestId('service-professionals')
  const does = (name: string) =>
    step.getByRole('checkbox', { name: sv.fields.professionals.does.replace('{name}', name) })
  return { step, does }
}

for (const [device, viewport] of [
  ['computador', { width: 1440, height: 900 }],
  ['celular', { width: 390, height: 844 }],
] as const) {
  test(`${device}: passo Profissionais só marca quem faz, sem nenhum campo de preço`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    await login(page)
    const { step, does } = await openProfessionalsStep(page)
    await expect(step.getByText(sv.fields.professionals.hint)).toBeVisible()
    await expect(does('Ana Costa')).toBeChecked()
    await expect(does('Rui Lima')).toBeChecked()
    await expect(does('Bia Souto')).not.toBeChecked()
    await expect(step.getByRole('textbox')).toHaveCount(0)
    await expect(step.locator('input[inputmode="decimal"]')).toHaveCount(0)
  })
}

test('Agendar oferece só quem faz o serviço, sempre com o preço do serviço', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const p = await openSchedule(page, '2027-03-15')
  const professional = p.getByLabel(sc.when.professional, { exact: true })
  const labels = await optionLabels(professional)
  expect(labels).toContain('Ana Costa')
  expect(labels).toContain('Rui Lima')
  expect(labels).not.toContain('Bia Souto')
  await p.getByTestId('schedule-charge').getByRole('radio', { name: sc.charge.single }).click()
  for (const name of ['Ana Costa', 'Rui Lima']) {
    await professional.selectOption({ label: name })
    await expect(p.getByTestId('schedule-price-value')).toHaveText('60,00 €')
  }
})

test('Nova venda não pede profissional: vale o pack do serviço e a venda não prende ninguém', async ({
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
  const pack = p.getByRole('radio', {
    name: s.packs.option.replace('{sessions}', '5').replace('{total}', '300,00 €'),
  })
  await expect(pack).toHaveAttribute('aria-checked', 'true')
  await expect(p.getByLabel(GONE.saleProfessional, { exact: true })).toHaveCount(0)
  await expect(p.getByTestId('sale-summary-professional')).toHaveCount(0)
  await p.getByRole('button', { name: /^Registar 300,00\s€$/ }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  const sales = await db<{ professional_user_id: string | null; total_cents: string }>(
    'select professional_user_id, total_cents from public.sales where organization_id = $1',
    [ORG],
  )
  expect(sales).toEqual([{ professional_user_id: null, total_cents: '30000' }])

  // No Agendar a venda vem sugerida e o profissional continua livre entre quem faz.
  const a = await openSchedule(page, '2027-03-16')
  await expect(a.getByText(sc.charge.suggested)).toBeVisible()
  const professional = a.getByLabel(sc.when.professional, { exact: true })
  await expect(professional).toBeEnabled()
  for (const who of [ANA, RUI]) {
    await professional.selectOption({ label: who.fullName })
    await expect(professional).toHaveValue(who.userId)
  }
  expect(await optionLabels(professional)).not.toContain('Bia Souto')
})

test('painel da venda não tem "Trocar profissional"', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/vendas')
  await page.getByRole('button', { name: sl.table.openSale.replace('{service}', 'Fisio') }).click()
  await page.getByTestId('sale-panel').getByRole('button', { name: ptPT.shell.moreActions }).click()
  await expect(page.getByRole('menuitem').filter({ hasText: sl.panel.menu.print })).toBeVisible()
  await expect(page.getByRole('menuitem').filter({ hasText: GONE.changeProfessional })).toHaveCount(
    0,
  )
})

// Por último: muda quem faz o serviço.
test('marcar e guardar grava só quem faz, e o Agendar passa a oferecer a pessoa', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const { does } = await openProfessionalsStep(page)
  await does('Bia Souto').check()
  const dialog = page.getByTestId('service-dialog')
  await dialog.getByRole('button', { name: sv.edit.save, exact: true }).click()
  await expect(dialog).toHaveCount(0)
  const rows = await db<{ user_id: string; single_price_cents: string | null }>(
    `select user_id, single_price_cents from public.service_professionals
      where organization_id = $1 and service_id = $2 order by user_id`,
    [ORG, FISIO],
  )
  expect(rows).toEqual(
    [ANA, RUI, BIA].map((who) => ({ user_id: who.userId, single_price_cents: null })),
  )
  const p = await openSchedule(page, '2027-03-17')
  expect(await optionLabels(p.getByLabel(sc.when.professional, { exact: true }))).toContain(
    'Bia Souto',
  )
})
