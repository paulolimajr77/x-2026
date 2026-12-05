// Financeiro › Lançamentos (tarefa 1.21) contra o Supabase LOCAL com o seed (ver login.spec.ts).
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

// Os testes gravam lançamentos nas mesmas clínicas: um de cada vez.
test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG_PT = '0b000000-0000-4000-8000-000000000002'
const f = ptPT.finance

// Clínica própria dos testes com paciente (os do seed são apagados por outros testes).
const OWNER = {
  userId: 'e1210000-0000-4000-8000-000000000001',
  orgId: 'e1210000-0000-4000-8000-00000000000a',
  slug: 'e2e-financeiro',
  orgName: 'Clínica E2E Financeiro',
  email: 'dona@teste121.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
}
const PROFESSIONAL = {
  ...OWNER,
  userId: 'e1210000-0000-4000-8000-000000000002',
  email: 'prof@teste121.local',
  role: 'Profissional' as const,
  collaboratorType: 'health_professional' as const,
}
const PATIENT = 'e1210000-0000-4000-8000-0000000000f1'

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

type Row = {
  kind: string
  description: string
  amount_cents: string
  due_date: string
  status: string
  planned_method: string | null
  paid_method: string | null
  category: string | null
  patient_id: string | null
  recurrence_kind: string
}

const rowsOf = (orgId: string) =>
  db<Row>(
    `select e.kind, e.description, e.amount_cents, e.due_date::text as due_date, e.status,
            e.planned_method, e.paid_method, coalesce(c.default_key, c.name) as category,
            e.patient_id, e.recurrence_kind
       from public.finance_entries e
       join public.finance_categories c on c.id = e.category_id
      where e.organization_id = $1
      order by e.due_date, e.kind, e.description`,
    [orgId],
  )

const clean = () => db('delete from public.finance_entries where organization_id = $1', [ORG_PT])

test.beforeAll(async () => {
  await createTempMember(OWNER)
  await addTempPerson(PROFESSIONAL)
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Joana Teste Financeiro', '+351912121001')`,
    [PATIENT, OWNER.orgId],
  )
  await clean()
})
test.afterAll(async () => {
  await clean()
  await removeTempMember(PROFESSIONAL)
  await removeTempMember(OWNER)
})

const panel = (page: Page) => page.getByTestId('side-panel')
const column = (page: Page, kind: 'income' | 'expense') => page.getByTestId(`column-${kind}`)
const entries = (page: Page, kind: 'income' | 'expense') =>
  column(page, kind).getByTestId('finance-entry')

async function openPanel(page: Page, button: string) {
  await page.getByRole('button', { name: button, exact: true }).click()
  await expect(panel(page)).toBeVisible()
}

async function fillBasics(page: Page, description: string, amount: string, due: string) {
  const p = panel(page)
  await p.getByLabel(f.panel.description, { exact: true }).fill(description)
  await p.locator('input[name="amount"]').fill(amount)
  await p.locator('input[name="due_date"]').fill(due)
}

const more = (page: Page) => panel(page).getByRole('button', { name: f.panel.more }).click()
const choose = (page: Page, option: string) =>
  panel(page).getByRole('radio', { name: option, exact: true }).click()
const save = (page: Page, label: string) =>
  panel(page).getByRole('button', { name: label, exact: true }).click()

test('"Mais detalhes" começa recolhido, abre e volta a recolher', async ({ page }) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2027-01')
  await openPanel(page, f.newExpense)
  const notes = panel(page).locator('textarea[name="notes"]')
  await expect(notes).toBeHidden()
  await more(page)
  await expect(notes).toBeVisible()
  await more(page)
  await expect(notes).toBeHidden()
})

test('erro em campo de "Mais detalhes" recolhido reabre a seção', async ({ page }) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2027-01')
  await openPanel(page, f.newExpense)
  await fillBasics(page, 'Erro escondido', '10', '2027-01-05')
  await more(page)
  await choose(page, f.panel.recurrences.installments)
  const count = panel(page).locator('input[name="count"]')
  await count.fill('1')
  await more(page)
  await expect(count).toBeHidden()
  await save(page, f.panel.saveExpense)
  await expect(count).toBeVisible()
  await expect(count).toHaveAttribute('aria-invalid', 'true')
})

test('despesa fixa mensal e receita parcelada: os meses, o 28/02 e o "Pago"', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/financeiro/lancamentos?mes=2027-01')
  await expect(page.getByTestId('finance-month')).toContainText('janeiro de 2027')

  await openPanel(page, f.newExpense)
  await fillBasics(page, 'Renda', '800', '2027-01-31')
  await more(page)
  await choose(page, f.panel.recurrences.fixed)
  await expect(panel(page).locator('select[name="interval"]')).toHaveValue('monthly')
  await save(page, f.panel.saveExpense)
  await expect(panel(page)).toHaveCount(0)

  await expect(entries(page, 'expense')).toHaveCount(1)
  await expect(entries(page, 'expense')).toContainText('Renda')
  await expect(entries(page, 'expense')).toContainText('800,00')
  await expect(page.getByTestId('card-payable')).toContainText('800,00')

  await page.getByRole('link', { name: f.month.next }).click()
  await expect(page.getByTestId('finance-month')).toContainText('fevereiro de 2027')
  await expect(entries(page, 'expense')).toContainText('28/02')

  await page.getByRole('link', { name: f.month.previous }).click()
  await expect(page.getByTestId('finance-month')).toContainText('janeiro de 2027')
  await entries(page, 'expense').getByRole('button', { name: f.item.markPaid, exact: true }).click()
  // A data proposta é a de hoje na clínica; a forma, a escolhida aqui.
  await panel(page).locator('select[name="paid_method"]').selectOption('mbway')
  await save(page, f.item.confirmPayment)
  await expect(panel(page)).toHaveCount(0)
  // O grupo de pagos começa recolhido (1.21c): abre para ver o lançamento.
  await column(page, 'expense')
    .getByRole('button', { name: /^Pagos/ })
    .click()
  await expect(entries(page, 'expense').getByText(f.item.paid, { exact: true })).toBeVisible()
  await expect(page.getByTestId('card-payable')).toContainText('0,00')
  // Só há a despesa no mês: o resultado previsto é negativo, com o sinal.
  await expect(page.getByTestId('card-result')).toContainText('-800,00')

  await openPanel(page, f.newIncome)
  await fillBasics(page, 'Programa de reabilitação', '1.000,00', '2027-01-15')
  await more(page)
  await choose(page, f.panel.recurrences.installments)
  await panel(page).locator('input[name="count"]').fill('3')
  await expect(page.getByTestId('installment-preview')).toContainText('333,33')
  await expect(page.getByTestId('installment-preview')).toContainText('333,34')
  await save(page, f.panel.saveIncome)
  await expect(panel(page)).toHaveCount(0)

  for (const [month, amount] of [
    ['2027-01', '333,33'],
    ['2027-02', '333,33'],
    ['2027-03', '333,34'],
  ]) {
    await page.goto(`/financeiro/lancamentos?mes=${month}`)
    await expect(entries(page, 'income')).toHaveCount(1)
    await expect(entries(page, 'income')).toContainText(amount)
  }

  const rows = await rowsOf(ORG_PT)
  expect(rows.filter((r) => r.kind === 'expense')).toHaveLength(12)
  expect(rows.filter((r) => r.kind === 'income').map((r) => r.amount_cents)).toEqual([
    '33333',
    '33333',
    '33334',
  ])
  expect(rows.filter((r) => r.status === 'paid')).toEqual([
    expect.objectContaining({ due_date: '2027-01-31', paid_method: 'mbway' }),
  ])
})

test('recusa mantém o que foi escolhido e o reenvio grava exatamente aquilo', async ({ page }) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2027-04')
  await openPanel(page, f.newIncome)
  const p = panel(page)

  // Categoria nova, criada por cima do painel, sem perder o formulário.
  await p.getByLabel(f.panel.description, { exact: true }).fill('Aula avulsa')
  await p.getByRole('button', { name: f.panel.manageCategories }).click()
  const categories = page.getByTestId('categories-panel')
  await page.getByRole('button', { name: f.categories.new, exact: true }).click()
  await categories.getByLabel(f.categories.name, { exact: true }).fill('Aulas')
  await categories.getByRole('button', { name: f.categories.save, exact: true }).click()
  await expect(categories.getByRole('listitem').filter({ hasText: 'Aulas' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(categories).toHaveCount(0)

  await p.getByLabel(f.panel.patient, { exact: true }).fill('Joana')
  await p.getByRole('button', { name: /Joana Teste Financeiro/ }).click()
  await p.locator('input[name="amount"]').fill('0')
  await p.locator('input[name="due_date"]').fill('2027-04-10')
  await p.locator('select[name="category_id"]').selectOption({ label: 'Aulas' })
  await p.locator('select[name="planned_method"]').selectOption('multibanco')
  await more(page)
  await choose(page, f.panel.recurrences.fixed)
  await p.locator('select[name="interval"]').selectOption('quarterly')
  await save(page, f.panel.saveIncome)

  await expect(p.getByText(f.errors.invalidAmount)).toBeVisible()
  await expect(p.locator('select[name="category_id"] option:checked')).toHaveText('Aulas')
  await expect(p.locator('select[name="planned_method"]')).toHaveValue('multibanco')
  await expect(p.locator('select[name="interval"]')).toHaveValue('quarterly')
  expect(await rowsOf(OWNER.orgId)).toEqual([])

  await p.locator('input[name="amount"]').fill('25,50')
  await save(page, f.panel.saveIncome)
  await expect(p).toHaveCount(0)
  const rows = await rowsOf(OWNER.orgId)
  expect(rows.map((r) => r.due_date)).toEqual([
    '2027-04-10',
    '2027-07-10',
    '2027-10-10',
    '2028-01-10',
  ])
  for (const row of rows) {
    expect(row).toMatchObject({
      kind: 'income',
      amount_cents: '2550',
      category: 'Aulas',
      planned_method: 'multibanco',
      patient_id: PATIENT,
      recurrence_kind: 'fixed',
      status: 'pending',
    })
  }
  await expect(entries(page, 'income')).toContainText('Joana Teste Financeiro')
})

test('editar muda só a ocorrência; buscar, filtrar e excluir', async ({ page }) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2027-04')
  const menu = () => entries(page, 'income').getByTestId('entry-menu').click()

  await menu()
  await page.getByRole('menuitem', { name: f.item.edit }).click()
  const p = panel(page)
  await expect(p.locator('input[name="amount"]')).toHaveValue('25,50')
  await p.locator('input[name="amount"]').fill('30')
  await save(page, f.panel.saveIncome)
  await expect(p).toHaveCount(0)
  await expect(entries(page, 'income')).toContainText('30,00')
  const rows = await rowsOf(OWNER.orgId)
  expect(rows.map((r) => r.amount_cents)).toEqual(['3000', '2550', '2550', '2550'])
  // A edição não tirou o paciente nem a forma.
  expect(rows[0]).toMatchObject({ patient_id: PATIENT, planned_method: 'multibanco' })

  const search = page.getByRole('searchbox', { name: f.filters.search })
  await search.fill('ninguém')
  await expect(entries(page, 'income')).toHaveCount(0)
  await search.fill('joana')
  await expect(entries(page, 'income')).toHaveCount(1)
  await page.getByLabel(f.filters.category).selectOption({ label: f.categories.default.sales })
  await expect(entries(page, 'income')).toHaveCount(0)
  await page.getByLabel(f.filters.category).selectOption({ label: 'Aulas' })
  await expect(entries(page, 'income')).toHaveCount(1)

  await menu()
  await page.getByRole('menuitem', { name: f.item.delete }).click()
  await page
    .getByTestId('center-dialog')
    .getByRole('button', { name: f.remove.confirm, exact: true })
    .click()
  await expect(entries(page, 'income')).toHaveCount(0)
  expect(await rowsOf(OWNER.orgId)).toHaveLength(3)
})

test('painel desatualizado não desfaz um pagamento', async ({ page }) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2027-07')
  await entries(page, 'income').getByTestId('entry-menu').click()
  await page.getByRole('menuitem', { name: f.item.edit }).click()
  const p = panel(page)
  await expect(p.locator('input[name="amount"]')).toHaveValue('25,50')

  // Enquanto o painel está aberto, outra pessoa recebe o lançamento.
  await db(
    `update public.finance_entries set status = 'paid', paid_at = now(), paid_method = 'cash'
      where organization_id = $1 and due_date = '2027-07-10'`,
    [OWNER.orgId],
  )
  await p.locator('input[name="amount"]').fill('99')
  await save(page, f.panel.saveIncome)
  await expect(p.getByText(f.errors.entryChanged)).toBeVisible({ timeout: 20_000 })
  const row = (await rowsOf(OWNER.orgId)).find((r) => r.due_date === '2027-07-10')
  expect(row).toMatchObject({ status: 'paid', paid_method: 'cash', amount_cents: '2550' })
})

test('outra clínica não vê; profissional sem financeiro não abre a tela', async ({ page }) => {
  await login(page, 'admin.br@teste.local')
  await page.goto('/financeiro/lancamentos?mes=2027-07')
  await expect(page.getByTestId('column-income')).toBeVisible()
  await expect(page.getByText('Joana Teste Financeiro')).toHaveCount(0)
  await expect(page.getByTestId('finance-entry')).toHaveCount(0)

  await page.context().clearCookies()
  await login(page, PROFESSIONAL.email)
  await page.goto('/financeiro/lancamentos?mes=2027-07')
  await expect(page.getByRole('heading', { name: '404' })).toBeVisible()
  await expect(page.getByTestId('column-income')).toHaveCount(0)
  await expect(page.getByText('Joana Teste Financeiro')).toHaveCount(0)
})

test('vencidos de meses anteriores aparecem em aviso, com link para o mais antigo', async ({
  page,
}) => {
  await db(
    `insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date, category_id)
     select $1::uuid, 'expense', 'Conta esquecida', 1200, '2020-03-05', c.id
       from public.finance_categories c
      where c.organization_id = $1::uuid and c.default_key = 'rent'`,
    [OWNER.orgId],
  )
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2027-07')
  await expect(page.getByTestId('card-payable')).toContainText(f.cards.noOverdue)
  expect(f.cards.noOverdue).toContain('neste mês')
  const notice = column(page, 'expense').getByTestId('earlier-overdue')
  await expect(notice).toContainText(/1 vencido em meses anteriores \(12,00/)
  await expect(column(page, 'income').getByTestId('earlier-overdue')).toHaveCount(0)
  await notice.getByRole('link').click()
  await expect(page.getByTestId('finance-month')).toContainText('março de 2020')
  await expect(entries(page, 'expense')).toContainText('Conta esquecida')
  await expect(page.getByTestId('earlier-overdue')).toHaveCount(0)
})

test('enviar o mesmo formulário duas vezes grava uma vez só, sem erro', async ({ page }) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2027-09')
  await openPanel(page, f.newExpense)
  await fillBasics(page, 'Clique duplo', '10', '2027-09-05')
  await more(page)
  await choose(page, f.panel.recurrences.installments)
  // Dois envios seguidos, como num reenvio: o botão desativado não é a proteção que vale.
  const sent: number[] = []
  page.on('response', (r) => {
    if (r.request().method() === 'POST') sent.push(r.status())
  })
  await panel(page)
    .locator('form')
    .evaluate((form: HTMLFormElement) => {
      form.requestSubmit()
      form.requestSubmit()
    })
  await expect(panel(page)).toHaveCount(0)
  await expect(entries(page, 'expense')).toHaveCount(1)
  // Só confere o banco depois de o servidor responder aos DOIS envios.
  await expect.poll(() => sent, { timeout: 15_000 }).toEqual([200, 200])
  const mine = (await rowsOf(OWNER.orgId)).filter((r) => r.description === 'Clique duplo')
  expect(mine.map((r) => r.due_date)).toEqual(['2027-09-05', '2027-10-05'])
})

test('num lançamento já pago, a edição corrige a forma usada', async ({ page }) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2027-07')
  // Recebido: o grupo começa recolhido (1.21c), abre para ver o lançamento.
  await column(page, 'income')
    .getByRole('button', { name: /^Recebidos/ })
    .click()
  await entries(page, 'income').getByTestId('entry-menu').click()
  await page.getByRole('menuitem', { name: f.item.edit }).click()
  const p = panel(page)
  await expect(p.locator('select[name="paid_method"]')).toHaveValue('cash')
  await p.locator('select[name="paid_method"]').selectOption('debit_card')
  await save(page, f.panel.saveIncome)
  await expect(p).toHaveCount(0)
  const row = (await rowsOf(OWNER.orgId)).find((r) => r.due_date === '2027-07-10')
  expect(row).toMatchObject({
    status: 'paid',
    paid_method: 'debit_card',
    planned_method: 'multibanco',
  })
})
