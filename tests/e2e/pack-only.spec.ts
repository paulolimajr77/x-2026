// Tarefa 1.33 contra o Supabase LOCAL com o seed (ver login.spec.ts): pacote fechado. Serviço só
// de pacote sem campo avulso nem "Desconto por quantidade", bloco Packs visível, guardar sem pack
// bloqueado, Nova venda só com os packs (sem desconto, total ao centavo e divisão por atendimento),
// serviço sem pack com aviso e "Cadastrar pack", janela ao desligar um pack, celular 390 px e a
// troca de profissional que abre com o valor do pack do serviço. Clínica própria; dados por SQL.
// Escrito ANTES do código (vermelho esperado); roda no CI.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { accept, confirmModal, dismiss, expectConfirm } from './helpers/confirm'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
// Servidor de desenvolvimento frio compila cada tela na primeira visita (lição de 07/12).
test.setTimeout(120_000)

// Textos NOVOS da 1.33 que ainda não estão no i18n (literais do plano, pt-PT). Quando o
// programador criar as chaves, estas constantes passam a ler delas.
const T = {
  packsTitle: 'Packs',
  perSessionInfo: /83,33\s€ por sessão \(a última leva os cêntimos\)/,
  needPack: 'Registe pelo menos um pack',
  offTitle: 'Desligar este pack?',
  packOffNote: 'As vendas já feitas com este pack não mudam.',
  offButton: 'Desligar pack',
  noPack: 'Este serviço ainda não tem pack. Registe o número de sessões e o valor.',
  registerPack: 'Registar pack',
  askSomeone: 'Peça a quem gere os serviços para registar o pack',
  singleOnlyHint:
    'Serviços marcados «só avulso» não se vendem aqui. Para vender pacote ou plano, ative em Configurações › Serviços.',
  noPackReference: 'Esta venda não tem pack de referência: indique o novo total',
  perSessionSplit: /5\s×\s83,33\s€\s\+\s1\s×\s83,35\s€\s\(a última sessão leva os cêntimos\)/,
  discountToggle: ptPT.services.fields.discountToggle, // "Desconto por quantidade" (sai da tela)
}

const DEV_PASSWORD = 'senha-dev-local-123'
const s = ptPT.sales.panel
const sl = ptPT.sales.list
const cp = ptPT.sales.changeProfessional
const sv = ptPT.services
const ORG = '1a133000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a133000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-pack-fechado',
  orgName: 'Clínica E2E Pack fechado',
  email: 'packonly-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Pack',
}
const person = (n: string, fullName: string, role = 'Profissional') => ({
  userId: `1a133000-0000-4000-8000-00000000000${n}`,
  orgId: ORG,
  email: `packonly-${n}.e2e@teste.local`,
  password: DEV_PASSWORD,
  role,
  fullName,
})
const ANA = { ...person('2', 'Ana Costa'), collaboratorType: 'health_professional' as const }
const RUI = { ...person('3', 'Rui Lima'), collaboratorType: 'health_professional' as const }
const VERA = person('4', 'Vera Vendedora', 'Vende sem serviços')
const PILATES = '1a133000-0000-4000-8000-0000000000e1' // só pacote, sem avulso, 6 x 500 e 10 x 800
const SEM_PACK = '1a133000-0000-4000-8000-0000000000e2' // vende pacote e não tem pack
const SO_AVULSO = '1a133000-0000-4000-8000-0000000000e3'
const FISIO = '1a133000-0000-4000-8000-0000000000e4' // só pacote; Rui tem pack próprio
const PACK_FISIO = '1a133000-0000-4000-8000-0000000000d5'
const LEGADO = '1a133000-0000-4000-8000-0000000000e5' // serviço da venda antiga, sem pack
const PATIENT = '1a133000-0000-4000-8000-0000000000f1'

async function cleanup() {
  await removeTempMember(ADMIN)
  for (const p of [ANA, RUI, VERA]) await db('delete from auth.users where id = $1', [p.userId])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  for (const p of [ANA, RUI]) await addTempPerson(p)
  await db(
    `with r as (insert into public.roles (organization_id, name) values ($1, 'Vende sem serviços') returning id)
     insert into public.role_permissions (role_id, organization_id, permission_key)
     select r.id, $1, k from r, unnest(array['sales.view', 'sales.create', 'patients.view']) k`,
    [ORG],
  )
  await addTempPerson(VERA)
  // Serviços de pacote sem avulso (single_price_cents nulo): só existem se a 1.33 permitir.
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents)
     values ($1, $5, 'Pilates 6', 60, false, true, null),
            ($2, $5, 'Reabilitação', 60, false, true, null),
            ($3, $5, 'Fisio fechada', 30, false, true, null),
            ($4, $5, 'Fisio legada', 30, false, true, null)`,
    [PILATES, SEM_PACK, FISIO, LEGADO, ORG],
  )
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents) values ($1, $2, 'Consulta avulsa', 30, true, 8000)`,
    [SO_AVULSO, ORG],
  )
  await db(
    `insert into public.service_packs (organization_id, service_id, sessions, total_cents, sort)
     values ($1, $2, 6, 50000, 0), ($1, $2, 10, 80000, 1)`,
    [ORG, PILATES],
  )
  await db(
    `insert into public.service_packs (id, organization_id, service_id, sessions, total_cents)
     values ($1, $2, $3, 5, 24000)`,
    [PACK_FISIO, ORG, FISIO],
  )
  // Fisio fechada: Ana sem preço próprio (usa 240,00 do pack); Rui com pack próprio de 200,00.
  await db(
    `insert into public.service_professionals (organization_id, service_id, user_id, single_price_cents)
     values ($1, $2, $3, null), ($1, $2, $4, null), ($1, $5, $3, null), ($1, $5, $4, null)`,
    [ORG, FISIO, ANA.userId, RUI.userId, LEGADO],
  )
  await db(
    `insert into public.service_pack_prices (organization_id, pack_id, user_id, total_cents)
     values ($1, $2, $3, 20000)`,
    [ORG, PACK_FISIO, RUI.userId],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Maria Pack Fechado', '+351912133001')`,
    [PATIENT, ORG],
  )
  // Venda antiga, sem pack de referência (service_pack_id nulo), com o Rui.
  await db(
    `insert into public.sales (organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, sold_on,
       client_request_id, professional_user_id)
     values ($1, $2, $3, 'package', 5, 20000, 0, 20000, 4000, 'per_session', '2027-03-01',
       gen_random_uuid(), $4)`,
    [ORG, PATIENT, LEGADO, RUI.userId],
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
const packLabel = (sessions: number, total: string) =>
  s.packs.option.replace('{sessions}', String(sessions)).replace('{total}', total)

async function openNewSale(page: Page) {
  await page.goto('/vendas')
  await page.getByRole('button', { name: ptPT.sales.new, exact: true }).first().click()
  const p = top(page)
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Maria')
  await p.getByRole('button', { name: /Maria Pack Fechado/ }).click()
  return p
}

async function openEditor(page: Page, name: string) {
  await page.goto('/configuracoes/servicos')
  await page.getByRole('button', { name: sv.rowEditNamed.replace('{name}', name) }).click()
  const dialog = page.getByTestId('service-dialog')
  await dialog.getByRole('tab', { name: sv.edit.tabs.values }).click()
  return dialog
}

test('editor de serviço só de pacote: sem campo avulso e sem desconto por quantidade, Packs visível', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const dialog = await openEditor(page, 'Pilates 6')
  await expect(dialog.getByLabel(sv.fields.singlePrice, { exact: true })).toHaveCount(0)
  await expect(dialog.getByText(T.discountToggle)).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: sv.fields.tierAdd })).toHaveCount(0)
  const packs = dialog.getByTestId('packs-editor')
  await expect(packs).toBeVisible()
  await expect(packs.getByRole('heading', { name: T.packsTitle })).toBeVisible()
  await expect(packs.getByTestId('pack-0')).toBeVisible()
  await expect(packs.getByText(T.perSessionInfo).first()).toBeVisible()
  // O bloco está logo no topo: acima de qualquer outro cartão de valores.
  const box = await packs.boundingBox()
  expect(box && box.y < 600).toBe(true)
})

test('lista de serviços: coluna "Packs" com "6 sessões · 500,00 €" e "+1"', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/configuracoes/servicos')
  const row = page.getByTestId('service-row-Pilates 6')
  await expect(row).toContainText(/6 sessões · 500,00\s€/)
  await expect(row).toContainText('+1')
})

test('serviço novo só de pacote: sem pack não avança; com um pack avança', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/configuracoes/servicos')
  const dialog = page.getByTestId('service-dialog')
  await page.getByRole('button', { name: sv.new }).first().click()
  await dialog.getByLabel(sv.fields.name).fill('Serviço sem pack')
  await dialog.getByLabel(sv.fields.duration, { exact: true }).fill('45')
  await dialog.getByRole('button', { name: sv.wizard.next }).click()
  await dialog.getByRole('checkbox', { name: sv.fields.sell.package.title }).check()
  // Só pacote: o avulso começa desligado.
  const single = dialog.getByRole('checkbox', { name: sv.fields.sell.single.title })
  if (await single.isChecked()) await single.uncheck()
  await dialog.getByRole('button', { name: sv.wizard.next }).click()
  await expect(dialog.getByLabel(sv.fields.singlePrice, { exact: true })).toHaveCount(0)
  await expect(dialog.getByText(T.needPack)).toBeVisible()
  await expect(dialog.getByRole('button', { name: sv.wizard.next })).toBeDisabled()
  await dialog.getByRole('button', { name: sv.fields.packs.add }).click()
  const pack = dialog.getByTestId('pack-0')
  await pack.getByLabel(sv.fields.packs.sessions).fill('6')
  await pack.getByLabel(sv.fields.packs.total).fill('500')
  await expect(dialog.getByText(T.needPack)).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: sv.wizard.next })).toBeEnabled()
  // Nada foi gravado: descarta o rascunho.
  await dialog.getByRole('button', { name: sv.edit.cancel }).click()
  await page.getByTestId('discard-dialog').getByRole('button', { name: sv.wizard.discard }).click()
  const [{ n }] = await db<{ n: string }>(
    `select count(*)::text as n from public.services where organization_id = $1 and name = 'Serviço sem pack'`,
    [ORG],
  )
  expect(n).toBe('0')
})

test('desligar um pack abre a janela; Cancelar não desliga', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const dialog = await openEditor(page, 'Pilates 6')
  const toggle = dialog.getByTestId('pack-1').getByRole('switch', { name: sv.fields.packs.active })
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expectConfirm(page, T.packOffNote)
  await dismiss(page)
  await expect(toggle).toBeChecked()
  // Confirmar desliga na tela (só grava ao guardar o serviço; nada some do banco aqui).
  await toggle.click()
  await expect(confirmModal(page)).toContainText(T.offTitle)
  await accept(page, T.offButton)
  await expect(toggle).not.toBeChecked()
  const [{ n }] = await db<{ n: string }>(
    'select count(*)::text as n from public.service_packs where service_id = $1 and active',
    [PILATES],
  )
  expect(n).toBe('2')
})

test('Nova venda de pacote: só os chips dos packs, sem desconto, total 500,00 € e a divisão por atendimento', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const p = await openNewSale(page)
  // Dica "só avulso": aparece sem serviço escolhido, com o texto novo, e some ao escolher.
  await expect(p.getByText(T.singleOnlyHint)).toBeVisible()
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Pilates 6' })
  await expect(p.getByText(T.singleOnlyHint)).toHaveCount(0)

  const six = p.getByRole('radio', { name: packLabel(6, '500,00 €') })
  const ten = p.getByRole('radio', { name: packLabel(10, '800,00 €') })
  await expect(six).toHaveAttribute('aria-checked', 'true')
  await expect(ten).toHaveAttribute('aria-checked', 'false')
  // Sem "Outra quantidade", sem quantidade à mão e sem campo de desconto.
  await expect(p.getByText(s.packs.other, { exact: true })).toHaveCount(0)
  await expect(p.getByRole('button', { name: s.quantityPlus, exact: true })).toHaveCount(0)
  await expect(p.getByRole('button', { name: s.changeDiscount, exact: true })).toHaveCount(0)
  await expect(p.getByLabel(/^Desconto \(/)).toHaveCount(0)
  await expect(p.getByTestId('sale-total')).toHaveText(/500,00\s€/)

  // Por atendimento: 5 × 83,33 € + 1 × 83,35 €.
  await p.getByRole('radio', { name: s.modes.per_session, exact: true }).click()
  await expect(p.getByTestId('per-session-hint')).toContainText(
    /5\s×\s83,33\s€\s\+\s1\s×\s83,35\s€/,
  )
  await p.getByRole('button', { name: /^Registar 500,00\s€$/ }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  const rows = await db<{
    quantity: number
    full_price_cents: string
    discount_cents: string
    total_cents: string
    service_pack_id: string | null
  }>(
    `select quantity, full_price_cents::text, discount_cents::text, total_cents::text, service_pack_id
       from public.sales where organization_id = $1 and service_id = $2`,
    [ORG, PILATES],
  )
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    quantity: 6,
    full_price_cents: '50000',
    discount_cents: '0',
    total_cents: '50000',
  })
  expect(rows[0].service_pack_id).not.toBeNull()
})

test('serviço de pacote sem pack: aviso, "Cadastrar pack" e Registar desligado', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const p = await openNewSale(page)
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Reabilitação' })
  await expect(p.getByText(T.noPack)).toBeVisible()
  await expect(p.getByRole('button', { name: T.registerPack, exact: true })).toBeVisible()
  await expect(p.getByRole('button', { name: /^Registar(?!\s+pack$)/ })).toBeDisabled()
  // "Cadastrar pack" leva ao editor do serviço.
  await p.getByRole('button', { name: T.registerPack, exact: true }).click()
  await expect(page.getByTestId('service-dialog')).toBeVisible()
})

test('quem não edita serviços vê o pedido de ajuda, sem o botão "Cadastrar pack"', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, VERA.email)
  const p = await openNewSale(page)
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Reabilitação' })
  await expect(p.getByText(T.noPack)).toBeVisible()
  await expect(p.getByText(T.askSomeone)).toBeVisible()
  await expect(p.getByRole('button', { name: T.registerPack, exact: true })).toHaveCount(0)
})

test('celular 390 px: Nova venda de pacote cabe na tela, com os chips e o total', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })
  const page = await context.newPage()
  await login(page)
  const p = await openNewSale(page)
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Pilates 6' })
  const six = p.getByRole('radio', { name: packLabel(6, '500,00 €') })
  const ten = p.getByRole('radio', { name: packLabel(10, '800,00 €') })
  await expect(six).toBeVisible()
  await ten.tap()
  await expect(p.getByTestId('sale-total')).toHaveText(/800,00\s€/)
  await six.tap()
  await p.getByRole('radio', { name: s.modes.per_session, exact: true }).tap()
  await expect(p.getByTestId('per-session-hint')).toBeVisible()
  for (const el of [six, ten, p.getByTestId('per-session-hint')]) {
    const box = await el.boundingBox()
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true)
  }
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  )
  expect(overflow).toBe(false)
  await context.close()
})

test('troca de profissional para quem não tem preço próprio: abre com o valor do pack do serviço e já avisa', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  // Venda de 200,00 € com o Rui (pack próprio), pela tela.
  const p = await openNewSale(page)
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Fisio fechada' })
  await p.getByLabel(s.saleProfessional, { exact: true }).selectOption({ label: 'Rui Lima' })
  await expect(p.getByRole('radio', { name: packLabel(5, '200,00 €') })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await p.getByRole('button', { name: /^Registar 200,00\s€$/ }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)

  await page.goto('/vendas')
  await page
    .getByRole('button', { name: sl.table.openSale.replace('{service}', 'Fisio fechada') })
    .click()
  const panel = page.getByTestId('sale-panel')
  await panel.getByRole('button', { name: ptPT.shell.moreActions }).click()
  await page.getByRole('menuitem').filter({ hasText: sl.panel.changeProfessional }).click()
  const dialog = page.getByTestId('change-professional-dialog')
  await expect(dialog).toBeVisible()
  // A Ana não tem preço próprio: o campo abre com 240,00 (valor do pack do serviço), não 200,00.
  await expect(dialog.getByLabel(cp.to)).toHaveValue(ANA.userId)
  await expect(dialog.getByLabel(cp.total)).toHaveValue('240,00')
  // O aviso do que falta pagar aparece sem digitar nada.
  await expect(dialog.getByTestId('change-effect-open')).toContainText(/200,00\s€/)
  await expect(dialog.getByTestId('change-effect-open')).toContainText(/240,00\s€/)
  // Voltar ao Rui (preço próprio 200,00) muda o campo.
  await dialog.getByLabel(cp.to).selectOption({ label: 'Rui Lima' })
  await expect(dialog.getByLabel(cp.total)).toHaveValue('200,00')
  await dialog.getByLabel(cp.to).selectOption({ label: 'Ana Costa' })
  await expect(dialog.getByLabel(cp.total)).toHaveValue('240,00')
  await dialog.getByRole('button', { name: ptPT.shell.cancel, exact: true }).click()
})

test('troca de profissional em venda sem pack: campo vazio, aviso de referência e Confirmar desligado', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/vendas')
  await page
    .getByRole('button', { name: sl.table.openSale.replace('{service}', 'Fisio legada') })
    .click()
  const panel = page.getByTestId('sale-panel')
  await panel.getByRole('button', { name: ptPT.shell.moreActions }).click()
  await page.getByRole('menuitem').filter({ hasText: sl.panel.changeProfessional }).click()
  const dialog = page.getByTestId('change-professional-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel(cp.total)).toHaveValue('')
  await expect(dialog.getByText(T.noPackReference)).toBeVisible()
  await expect(dialog.getByRole('button', { name: cp.confirm, exact: true })).toBeDisabled()
  await dialog.getByLabel(cp.total).fill('250')
  await expect(dialog.getByRole('button', { name: cp.confirm, exact: true })).toBeEnabled()
  await dialog.getByRole('button', { name: ptPT.shell.cancel, exact: true }).click()
})
