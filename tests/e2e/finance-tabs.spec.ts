// Financeiro › Lançamentos em abas (1.47e): Vencidas | A vencer | Recebidas/Pagas em cada coluna.
// Clínica PRÓPRIA e temporária (ids, e-mail e slug só deste arquivo). Meses fixos: 2026-01 (tudo
// no passado) e 2099-01 (tudo no futuro). "Vence hoje" usa o mês atual e a data de hoje do banco
// no fuso da clínica (Europe/Lisbon), semeada dentro do próprio teste (perto da meia-noite o
// teste pode ver o dia virar; rode fora desse horário).
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const f = ptPT.finance
// As chaves novas (tab*) entram com o código; até lá ficam indefinidas e o teste cai pelo testid.
const cols = new Proxy(f.columns as Record<string, string>, {
  get: (o, k: string) => o[k] ?? `<chave ${k} ausente>`,
})

const OWNER = {
  userId: 'e147e000-0000-4000-8000-000000000001',
  orgId: 'e147e000-0000-4000-8000-00000000000a',
  slug: 'e2e-financeiro-abas',
  orgName: 'Clínica E2E Abas',
  email: 'dona@teste147e.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
}
const id = (n: number) => `e147e000-0000-4000-8000-0000000000${n.toString(16).padStart(2, '0')}`
const E_TODAY = id(0x20)

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 60_000 })
}

type Kind = 'income' | 'expense'
const column = (page: Page, kind: Kind) => page.getByTestId(`column-${kind}`)
const entries = (page: Page, kind: Kind) => column(page, kind).getByTestId('finance-entry')
const tab = (page: Page, kind: Kind, value: 'attention' | 'upcoming' | 'paid') =>
  page.getByTestId(`tab-${kind}-${value}`)

async function seed(
  kind: Kind,
  n: number,
  description: string,
  cents: number,
  due: string,
  paid = false,
) {
  const category = `(select id from public.finance_categories
                      where organization_id = $1 and kind = '${kind}' order by created_at limit 1)`
  await db(
    `insert into public.finance_entries
         (id, organization_id, kind, description, amount_cents, due_date, category_id
          ${paid ? ', status, paid_at, paid_method' : ''})
       values ($2, $1, '${kind}', $3, $4, $5, ${category}
          ${paid ? ", 'paid', '2026-01-20T12:00:00Z', 'cash'" : ''})`,
    [OWNER.orgId, id(n), description, cents, due],
  )
}

test.beforeAll(async () => {
  await createTempMember(OWNER)
  await seed('income', 1, 'Vencida Alfa', 10000, '2026-01-10')
  await seed('income', 2, 'Vencida Beta', 25000, '2026-01-12')
  await seed('income', 3, 'Recebida Gama', 90000, '2026-01-20', true)
  await seed('expense', 4, 'Aluguer futuro', 80000, '2099-01-05')
  await seed('expense', 5, 'Conta paga futura', 30000, '2099-01-06', true)
  // Despesa em 2026-01 para o teste de celular ter abas nas duas colunas (coluna vazia não tem abas).
  await seed('expense', 6, 'Despesa vencida', 5000, '2026-01-15')
})
test.afterAll(async () => {
  await removeTempMember(OWNER)
})

test('receitas de 2026-01: contagens nas abas, abre em Vencidas, Recebidas oferece voltar a pendente', async ({
  page,
}) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2026-01')
  await expect(tab(page, 'income', 'attention')).toContainText(cols.tabOverdue)
  await expect(tab(page, 'income', 'attention')).toContainText(/2 · 350,00\s*€/)
  await expect(tab(page, 'income', 'upcoming')).toContainText(cols.tabUpcoming)
  await expect(tab(page, 'income', 'upcoming')).toContainText(/0 · 0,00\s*€/)
  await expect(tab(page, 'income', 'paid')).toContainText(cols.tabReceived)
  await expect(tab(page, 'income', 'paid')).toContainText(/1 · 900,00\s*€/)
  await expect(tab(page, 'income', 'attention')).toHaveAttribute('aria-selected', 'true')
  await expect(entries(page, 'income')).toHaveCount(2)

  await tab(page, 'income', 'paid').click()
  await expect(entries(page, 'income')).toHaveCount(1)
  await expect(entries(page, 'income').first()).toContainText('Recebida Gama')
  await entries(page, 'income').first().getByTestId('entry-menu').click()
  await page.getByRole('menuitem', { name: f.item.reopen, exact: true }).click()
  await expect(page.getByTestId('center-dialog')).toBeVisible() // não confirma
})

test('despesas de 2099-01: abre em A vencer, zero sem sinal de menos e aba vazia diz "Nada aqui"', async ({
  page,
}) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2099-01')
  const col = column(page, 'expense')
  await expect(tab(page, 'expense', 'upcoming')).toHaveAttribute('aria-selected', 'true')
  await expect(entries(page, 'expense')).toHaveCount(1)
  await expect(tab(page, 'expense', 'attention')).toContainText(/0 · 0,00\s*€/)
  await expect(tab(page, 'expense', 'upcoming')).toContainText(/1 · -800,00\s*€/)
  await expect(tab(page, 'expense', 'paid')).toContainText(cols.tabPaid)
  await expect(tab(page, 'expense', 'paid')).toContainText(/1 · -300,00\s*€/)
  await expect(col).not.toContainText('-0,00')

  await tab(page, 'expense', 'attention').click()
  await expect(col).toContainText(cols.tabEmpty)
  await expect(entries(page, 'expense')).toHaveCount(0)
  await expect(col).not.toContainText('-0,00')
})

test('mês atual: receita que vence hoje cai em Vencidas com o aviso "1 hoje"', async ({ page }) => {
  await seed('income', 0x20, 'Vence hoje', 5000, '2026-01-01') // data trocada logo abaixo
  await db(
    `update public.finance_entries set due_date = (now() at time zone 'Europe/Lisbon')::date
      where id = $1`,
    [E_TODAY],
  )
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos')
  await expect(tab(page, 'income', 'attention')).toHaveAttribute('aria-selected', 'true')
  await expect(tab(page, 'income', 'attention')).toContainText(/1 ·/)
  await expect(page.getByTestId('due-today-note')).toContainText('1 hoje')
  await db('delete from public.finance_entries where id = $1', [E_TODAY])
})

test('busca vale dentro da aba', async ({ page }) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2026-01')
  const search = page.getByRole('searchbox', { name: f.filters.search })
  await search.fill('Alfa')
  await expect(tab(page, 'income', 'attention')).toContainText(/1 ·/)
  await expect(entries(page, 'income')).toHaveCount(1)
  await search.fill('')
  await expect(tab(page, 'income', 'attention')).toContainText(/2 · 350,00\s*€/)
})

test('teclado: seta para a direita troca para a aba seguinte', async ({ page }) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2026-01')
  await tab(page, 'income', 'attention').focus()
  await page.keyboard.press('ArrowRight')
  await expect(tab(page, 'income', 'upcoming')).toHaveAttribute('aria-selected', 'true')
})

test('celular: colunas empilhadas, sem rolagem de lado, gatilhos de 44 px sem sobreposição', async ({
  page,
}) => {
  await login(page, OWNER.email)
  await page.goto('/financeiro/lancamentos?mes=2026-01')
  for (const width of [390, 440]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(tab(page, 'income', 'attention')).toBeVisible()
    await page.waitForTimeout(500) // layout assenta
    const income = await column(page, 'income').boundingBox()
    const expense = await column(page, 'expense').boundingBox()
    expect(expense!.y).toBeGreaterThanOrEqual(income!.y + income!.height - 1)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    for (const kind of ['income', 'expense'] as const) {
      const boxes = await Promise.all(
        (['attention', 'upcoming', 'paid'] as const).map((v) =>
          tab(page, kind, v as 'attention').boundingBox(),
        ),
      )
      boxes.forEach((b) => expect(b!.height).toBeGreaterThanOrEqual(43.5))
      for (let i = 0; i < 2; i++) {
        expect(boxes[i]!.x + boxes[i]!.width).toBeLessThanOrEqual(boxes[i + 1]!.x + 0.5)
      }
    }
  }
})
