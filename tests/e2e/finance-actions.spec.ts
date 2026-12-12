// Financeiro › menu do lançamento por situação, cobrança, recibo e acabamento da lista (1.21c).
// Clínica PRÓPRIA e temporária (ids, e-mails e endereço só deste arquivo): os arquivos de E2E rodam
// em paralelo, e nada aqui apaga ou conta dados das clínicas do seed.
// Datas fixas: a vencida é de 2026-01 (sempre no passado) e a futura é de 2099-01 (sempre no futuro),
// para "Vencido há N dias" e "Em dia" não dependerem do dia em que o teste roda.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const f = ptPT.finance

const OWNER = {
  userId: 'e121c000-0000-4000-8000-000000000001',
  orgId: 'e121c000-0000-4000-8000-00000000000a',
  slug: 'e2e-financeiro-acoes',
  orgName: 'Clínica E2E Cobrança',
  email: 'dona@teste121c.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
}
const PROFESSIONAL = {
  ...OWNER,
  userId: 'e121c000-0000-4000-8000-000000000002',
  email: 'prof@teste121c.local',
  role: 'Profissional' as const,
  collaboratorType: 'health_professional' as const,
}
const PATIENT = 'e121c000-0000-4000-8000-0000000000f1'
const PHONE = '+351912343001'
const SECRET = 'Tratamento sigiloso do joelho'
const E_OVERDUE = 'e121c000-0000-4000-8000-0000000000e1'
const E_EXPENSE = 'e121c000-0000-4000-8000-0000000000e2'
const E_PAID = 'e121c000-0000-4000-8000-0000000000e3'
const E_PENDING_FUTURE = 'e121c000-0000-4000-8000-0000000000e4'

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

const column = (page: Page, kind: 'income' | 'expense') => page.getByTestId(`column-${kind}`)
const entries = (page: Page, kind: 'income' | 'expense') =>
  column(page, kind).getByTestId('finance-entry')
const menu = (page: Page, kind: 'income' | 'expense') =>
  entries(page, kind).first().getByTestId('entry-menu')
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })

test.beforeAll(async () => {
  await createTempMember(OWNER)
  await addTempPerson(PROFESSIONAL)
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
       values ($1, $2, 'Maria Menu Teste', $3)`,
    [PATIENT, OWNER.orgId, PHONE],
  )
  const income = `(select id from public.finance_categories
                      where organization_id = $1 and kind = 'income' order by created_at limit 1)`
  const expense = `(select id from public.finance_categories
                       where organization_id = $1 and kind = 'expense' order by created_at limit 1)`
  await db(
    `insert into public.finance_entries
         (id, organization_id, kind, description, amount_cents, due_date, category_id, patient_id)
       values ($2, $1, 'income', $3, 90000, '2026-01-10', ${income}, $4)`,
    [OWNER.orgId, E_OVERDUE, SECRET, PATIENT],
  )
  await db(
    `insert into public.finance_entries
         (id, organization_id, kind, description, amount_cents, due_date, category_id, supplier_name)
       values ($2, $1, 'expense', 'Renda do espaço', 80000, '2099-01-05', ${expense}, 'Senhorio')`,
    [OWNER.orgId, E_EXPENSE],
  )
  // Já recebida, de outro mês: serve ao recibo e às recusas.
  await db(
    `insert into public.finance_entries
         (id, organization_id, kind, description, amount_cents, due_date, category_id, patient_id,
          status, paid_at, paid_method)
       values ($2, $1, 'income', 'Sessão avulsa', 15000, '2026-02-10', ${income}, $3,
               'paid', '2026-02-10T12:00:00Z', 'cash')`,
    [OWNER.orgId, E_PAID, PATIENT],
  )
  await db(
    `insert into public.finance_entries
         (id, organization_id, kind, description, amount_cents, due_date, category_id, patient_id)
       values ($2, $1, 'income', 'Ainda pendente', 5000, '2099-02-10', ${income}, $3)`,
    [OWNER.orgId, E_PENDING_FUTURE, PATIENT],
  )
})
test.afterAll(async () => {
  await removeTempMember(PROFESSIONAL)
  await removeTempMember(OWNER)
})

test('cobrar pelo WhatsApp: abre wa.me com o telefone e sem a descrição', async ({ page }) => {
  await page
    .context()
    .route('https://wa.me/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<p>wa</p>' }),
    )
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2026-01')
  const row = entries(page, 'income').first()
  await expect(row).toContainText(/Venceu há \d+ dias?/)
  await expect(page.getByTestId('card-receivable')).toContainText(/1 vencido · 900,00/)

  await menu(page, 'income').click()
  await expect(page.getByRole('menuitem')).toHaveText([
    f.item.confirmReceipt,
    f.item.edit,
    f.item.chargeWhatsApp,
    f.item.viewPatient,
    f.item.delete,
  ])
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    item(page, f.item.chargeWhatsApp).click(),
  ])
  await popup.waitForURL(/wa\.me\/351912343001/)
  const text = decodeURIComponent(popup.url())
  expect(text).toContain('Maria')
  expect(text).toContain('Clínica E2E Cobrança')
  expect(text).toContain('900,00')
  expect(text).not.toContain(SECRET)
  expect(text).not.toContain('sigiloso')
  await popup.close()
})

test('receber, recibo, voltar para pendente e o grupo Recebidos recolhido', async ({ page }) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2026-01')

  await menu(page, 'income').click()
  await item(page, f.item.confirmReceipt).click()
  const panel = page.getByTestId('side-panel')
  await panel.locator('select[name="paid_method"]').selectOption('mbway')
  await panel.getByRole('button', { name: f.item.confirmReceipt, exact: true }).click()
  await expect(panel).toHaveCount(0)

  // O grupo de recebidos começa recolhido, com a contagem e o total.
  const toggle = column(page, 'income').getByRole('button', { name: /Recebidos · 1 · 900,00/ })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(entries(page, 'income')).toHaveCount(0)
  await expect(column(page, 'income')).toContainText(f.columns.upToDate)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(entries(page, 'income')).toHaveCount(1)

  await menu(page, 'income').click()
  await expect(page.getByRole('menuitem')).toHaveText([
    f.item.receipt,
    f.item.reopen,
    f.item.edit,
    f.item.viewPatient,
    f.item.delete,
  ])
  await item(page, f.item.receipt).click()
  await expect(page.getByRole('heading', { name: f.receipt.title })).toBeVisible()
  const sheet = page.getByTestId('receipt')
  await expect(sheet).toContainText('900,00')
  await expect(sheet).toContainText('Maria Menu Teste')
  await expect(sheet).toContainText(SECRET)
  await expect(sheet).toContainText('Clínica E2E Cobrança')
  await expect(sheet).toContainText(f.receipt.footer)
  await expect(page.getByRole('button', { name: f.receipt.print })).toBeVisible()
  // Na impressão a casca do app (menu lateral e barra do topo) some.
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByTestId('sidebar-desktop')).toBeHidden()
  await expect(page.getByTestId('topbar')).toBeHidden()
  await expect(sheet).toBeVisible()
  await page.emulateMedia({ media: 'screen' })

  await page.goBack()
  await column(page, 'income')
    .getByRole('button', { name: /Recebidos/ })
    .click()
  await menu(page, 'income').click()
  await item(page, f.item.reopen).click()
  const dialog = page.getByTestId('center-dialog')
  await expect(dialog).toContainText(/recebimento de \d{2}\/\d{2}\/\d{4} é desfeito/)
  await dialog.getByLabel(f.reopen.reason).fill('Valor lançado errado')
  await dialog.getByRole('button', { name: f.reopen.confirm, exact: true }).click()
  await expect(dialog).toHaveCount(0)

  // Voltou para "Precisam de atenção", vencida, e o grupo de recebidos sumiu (vazio).
  await expect(entries(page, 'income')).toHaveCount(1)
  await expect(entries(page, 'income').first()).toContainText(/Venceu há \d+ dias?/)
  await expect(column(page, 'income').getByRole('button', { name: /Recebidos/ })).toHaveCount(0)
  await expect(column(page, 'income')).toContainText(f.columns.attention)
  const row = (
    await db<{ status: string; paid_at: string | null; paid_method: string | null }>(
      'select status, paid_at::text, paid_method from public.finance_entries where id = $1',
      [E_OVERDUE],
    )
  )[0]
  expect(row).toEqual({ status: 'pending', paid_at: null, paid_method: null })
})

test('despesa com sinal de menos e coluna em dia; despesa paga só volta para pendente', async ({
  page,
}) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2099-01')
  const col = column(page, 'expense')
  await expect(entries(page, 'expense')).toHaveCount(1)
  await expect(entries(page, 'expense').first()).toContainText('-800,00')
  await expect(col).toContainText(/A vencer · 1 · -800,00/)
  await expect(col).toContainText(f.columns.upToDate)

  await menu(page, 'expense').click()
  await expect(page.getByRole('menuitem')).toHaveText([
    f.item.confirmPayment,
    f.item.edit,
    f.item.delete,
  ])
  await page.keyboard.press('Escape')

  await db(
    `update public.finance_entries set status = 'paid', paid_at = now(), paid_method = 'cash'
      where id = $1`,
    [E_EXPENSE],
  )
  await page.reload()
  await col.getByRole('button', { name: /Pagos/ }).click()
  await menu(page, 'expense').click()
  await expect(page.getByRole('menuitem')).toHaveText([f.item.reopen, f.item.edit, f.item.delete])
})

test('quem já mudou o lançamento não é desfeito por uma tela velha', async ({ page }) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2026-02')
  await column(page, 'income')
    .getByRole('button', { name: /Recebidos/ })
    .click()
  await menu(page, 'income').click()
  await item(page, f.item.reopen).click()
  // Enquanto o diálogo está aberto, outra pessoa corrige o lançamento.
  await db(`update public.finance_entries set description = 'Sessão corrigida' where id = $1`, [
    E_PAID,
  ])
  await page.getByTestId('center-dialog').getByLabel(f.reopen.reason).fill('Valor lançado errado')
  await page
    .getByTestId('center-dialog')
    .getByRole('button', { name: f.reopen.confirm, exact: true })
    .click()
  await expect(page.getByTestId('center-dialog').getByText(f.errors.entryChanged)).toBeVisible()
  const [row] = await db<{ status: string }>(
    'select status from public.finance_entries where id = $1',
    [E_PAID],
  )
  expect(row.status).toBe('paid')
})

test('recibo: só quem vê o financeiro da clínica; nada de outra clínica nem de pendente', async ({
  page,
}) => {
  const notFound = () => expect(page.getByRole('heading', { name: '404' })).toBeVisible()

  await login(page, PROFESSIONAL.email)
  await page.goto(`/financeiro/recibo/${E_PAID}`)
  await notFound()
  await expect(page.getByTestId('receipt')).toHaveCount(0)
  await expect(page.getByText('Sessão')).toHaveCount(0)

  await page.context().clearCookies()
  await login(page, 'admin.br@teste.local')
  await page.goto(`/financeiro/recibo/${E_PAID}`)
  await notFound()
  await expect(page.getByTestId('receipt')).toHaveCount(0)

  await page.context().clearCookies()
  await login(page, OWNER.email)
  // Pendente e id que não existe: o mesmo aviso, sem dizer qual dos dois.
  await page.goto(`/financeiro/recibo/${E_PENDING_FUTURE}`)
  await notFound()
  await page.goto('/financeiro/recibo/nao-e-um-id')
  await notFound()
  await page.goto(`/financeiro/recibo/${E_PAID}`)
  await expect(page.getByTestId('receipt')).toContainText('150,00')
})

test('celular: sem rolagem de lado e o menu opera pelo teclado', async ({ page }) => {
  await login(page, OWNER.email)
  // O teste de entrada só enxerga o nome da clínica na tela larga; depois estreita.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/financeiro/lancamentos?mes=2026-01')
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)

  // 44 px de tolerância 43,5: a tela escala a fonte em ~98%, como nos outros testes de alvo de toque.
  const trigger = menu(page, 'income')
  const box = await trigger.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(43.5)
  await trigger.focus()
  await page.keyboard.press('Enter')
  const first = page.getByRole('menuitem').first()
  await expect(first).toBeVisible()
  // offsetHeight ignora a animação de abertura do menu (que encolhe a caixa por instantes).
  expect(
    await first.evaluate((el) => (el instanceof HTMLElement ? el.offsetHeight : 0)),
  ).toBeGreaterThanOrEqual(44)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitem')).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('Ver venda: painel só de leitura com o resumo da venda ligada ao lançamento', async ({
  page,
}) => {
  const SERVICE = 'e121c000-0000-4000-8000-0000000000d1'
  const SALE = 'e121c000-0000-4000-8000-0000000000d2'
  const E_SALE = 'e121c000-0000-4000-8000-0000000000e5'
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents)
     values ($1, $2, 'Pilates de solo', 60, true, true, 13000)`,
    [SERVICE, OWNER.orgId],
  )
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, sold_on,
       client_request_id, service_pack_id)
     values ($1, $2, $3, $4, 'package', 5, 65000, 0, 65000, 13000, 'installments', '2026-03-02',
       gen_random_uuid(), $5)`,
    [SALE, OWNER.orgId, PATIENT, SERVICE, await addPack(OWNER.orgId, SERVICE, 5, 65000)],
  )
  await db(
    `insert into public.finance_entries
       (id, organization_id, kind, description, amount_cents, due_date, category_id, patient_id,
        sale_id)
     values ($1, $2, 'income', 'Parcela da venda', 32500, '2026-03-20',
       (select id from public.finance_categories
         where organization_id = $2 and kind = 'income' order by created_at limit 1), $3, $4)`,
    [E_SALE, OWNER.orgId, PATIENT, SALE],
  )
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2026-03')
  await menu(page, 'income').click()
  await item(page, f.item.viewSale).click()
  const panel = page.getByTestId('sale-summary')
  await expect(panel).toContainText('Pilates de solo')
  await expect(panel).toContainText('Maria Menu Teste')
  await expect(panel).toContainText('650,00')
  await expect(panel).toContainText(f.sale.paymentModes.installments)
  await expect(panel).toContainText('02/03/2026')
})

test('quem criou e quem recebeu aparecem na lista e no painel', async ({ page }) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2099-03')
  await page.getByRole('button', { name: f.newIncome }).first().click()
  const panel = page.getByRole('dialog')
  await panel.getByLabel(f.panel.description).fill('Receita com autoria')
  await panel.getByLabel(/^Valor/).fill('45')
  await panel.getByLabel(f.panel.due).fill('2099-03-10')
  await panel.getByRole('button', { name: f.panel.saveIncome }).click()
  await expect(panel).toBeHidden()

  const row = entries(page, 'income').filter({ hasText: 'Receita com autoria' })
  await expect(row).toBeVisible()
  await expect(row.getByTestId('entry-paid-by')).toHaveCount(0)

  await row.getByRole('button', { name: f.item.markReceived }).click()
  await page.getByRole('dialog').getByRole('combobox').last().selectOption('cash')
  await page.getByRole('dialog').getByRole('button', { name: f.item.confirmReceipt }).click()
  await expect(page.getByRole('dialog')).toBeHidden()

  await column(page, 'income')
    .getByRole('button', { name: /Recebidos/ })
    .click()
  await expect(row.getByTestId('entry-paid-by')).toContainText(/^Recebido por .+ · \d{2}\/\d{2}/)

  await row.getByTestId('entry-menu').click()
  await item(page, f.item.edit).click()
  const history = page.getByTestId('entry-history')
  await expect(history).toContainText('Criado por ')
  await expect(history).toContainText('Recebido por ')
  await expect(history).not.toContainText(f.authorship.unknown)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('side-panel')).toHaveCount(0)

  // O clique no menu "…" pode se perder se o foco ainda está sendo devolvido ao
  // botão que abriu o painel (returnFocus do SidePanel). Clica de novo só com o menu fechado
  // (um 2.º clique com ele aberto o fecharia).
  // A linha pode ser redesenhada logo depois de fechar o painel e soltar o item ("detached"):
  // abrir o menu e clicar no item é um passo só, repetido até pegar.
  await expect(async () => {
    if ((await item(page, f.item.reopen).count()) === 0) await row.getByTestId('entry-menu').click()
    await item(page, f.item.reopen).click({ timeout: 2000 })
  }).toPass({ timeout: 15_000 })
  await page.getByTestId('center-dialog').getByLabel(f.reopen.reason).fill('Valor lançado errado')
  await page
    .getByTestId('center-dialog')
    .getByRole('button', { name: f.reopen.confirm, exact: true })
    .click()
  await expect(row.getByTestId('entry-paid-by')).toHaveCount(0)
})
