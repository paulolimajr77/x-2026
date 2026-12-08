// Tarefa 1.29 contra o Supabase LOCAL com o seed (ver login.spec.ts): o painel da venda completo.
// Editar o total pede justificativa e muda o que falta pagar; o histórico mostra antes, depois e o
// motivo; "Registrar <valor>" abre o recebimento da próxima parcela; quem não edita venda não vê
// os lápis; no celular o painel cabe sem rolagem lateral. Clínica própria; dados por SQL.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const sl = ptPT.sales.list
const adj = ptPT.sales.adjust
const ORG = '1a291000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a291000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-painel-venda',
  orgName: 'Clínica E2E Painel da venda',
  email: 'painel-venda-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Painel',
}
const VIEWER = {
  userId: '1a291000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'painel-venda-ve.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Só vê vendas',
  fullName: 'Vera Vê',
}
const SERVICE = '1a291000-0000-4000-8000-0000000000e1'
const PATIENT = '1a291000-0000-4000-8000-0000000000f1'
const SALE = '1a291000-0000-4000-8000-0000000000d1'
const today = `(now() at time zone 'Europe/Lisbon')::date`
const eur = (cents: number) =>
  new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(cents / 100)

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [VIEWER.userId])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db(
    `with r as (insert into public.roles (organization_id, name) values ($1, 'Só vê vendas') returning id)
     insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     select r.id, $1, k, case when k = 'patients.view' then 'team' end
       from r, unnest(array['sales.view', 'sales.finance_view', 'patients.view']) k`,
    [ORG],
  )
  await addTempPerson(VIEWER)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents)
     values ($1, $2, 'Pilates Painel', 30, true, true, 2000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Bruno Painel', '+351912291001')`,
    [PATIENT, ORG],
  )
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id,
       service_pack_id)
     values ($1, $2, $3, $4, 'package', 5, 10000, 0, 10000, 2000, 'installments', gen_random_uuid(), $5)`,
    [SALE, ORG, PATIENT, SERVICE, await addPack(ORG, SERVICE, 5, 10000)],
  )
  const category = `(select c.id from public.finance_categories c
    where c.organization_id = $1 and c.kind = 'income' and c.default_key = 'sales')`
  await db(
    `insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
       category_id, status, paid_at, patient_id, sale_id, installment_number, installment_count)
     values
       ($1, 'income', 'Pilates 1/2', 4000, ${today} - 10, ${category}, 'paid', now(), $2, $3, 1, 2),
       ($1, 'income', 'Pilates 2/2', 6000, ${today} + 20, ${category}, 'pending', null, $2, $3, 2, 2)`,
    [ORG, PATIENT, SALE],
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

// Os testes rodam em série: o total esperado é o da etapa (100 € antes do ajuste, 120 € depois).
async function openSale(page: Page, totalCents = 10000) {
  await page.goto('/vendas')
  await page
    .getByRole('button', { name: sl.table.openSale.replace('{service}', 'Pilates Painel') })
    .first()
    .click()
  const panel = page.getByTestId('sale-panel')
  // Os números chegam depois que o painel lê a venda.
  await expect(panel.getByTestId('sale-number-total')).toContainText(eur(totalCents), {
    timeout: 20_000,
  })
  return panel
}

test('editar o total pede justificativa, muda o que falta pagar e entra no histórico', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const panel = await openSale(page)
  await panel.getByRole('button', { name: sl.panel.numbers.editTotal }).click()
  const dialog = page.getByTestId('adjust-sale-dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByLabel(adj.total).fill('120,00')
  await expect(dialog.getByTestId('adjust-effect')).toContainText(eur(8000))
  // Sem justificativa não grava.
  await dialog.getByRole('button', { name: adj.confirm, exact: true }).click()
  await expect(dialog.getByText(ptPT.sales.errors.reasonRequired)).toBeVisible()
  const before = await db<{ total_cents: string }>(
    'select total_cents from public.sales where id = $1',
    [SALE],
  )
  expect(before[0].total_cents).toBe('10000')

  await dialog.getByLabel(adj.reason).fill('Sessão extra combinada')
  await dialog.getByRole('button', { name: adj.confirm, exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(panel.getByText(sl.panel.adjusted)).toBeVisible()
  await expect(panel.getByTestId('sale-number-total')).toContainText(eur(12000))
  await expect(panel.getByTestId('sale-number-open')).toContainText(eur(8000))
  const history = panel.getByTestId('sale-adjustments')
  await expect(history).toContainText(
    sl.panel.adjustmentTotal.replace('{from}', eur(10000)).replace('{to}', eur(12000)),
  )
  await expect(history).toContainText('Sessão extra combinada')
  const after = await db<{ total_cents: string; pending: string }>(
    `select s.total_cents,
            (select sum(amount_cents) from public.finance_entries
              where sale_id = s.id and status = 'pending') as pending
       from public.sales s where s.id = $1`,
    [SALE],
  )
  expect(after[0]).toEqual({ total_cents: '12000', pending: '8000' })
})

test('"Registrar" abre o recebimento da próxima parcela', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await openSale(page, 12000)
  await page
    .getByTestId('side-panel')
    .getByRole('button', { name: sl.panel.register.replace('{amount}', eur(8000)) })
    .click()
  await expect(
    page
      .getByTestId('side-panel')
      .last()
      .getByRole('heading', { name: ptPT.finance.item.confirmReceipt }),
  ).toBeVisible()
})

test('quem não edita venda não vê os lápis', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, VIEWER.email)
  const panel = await openSale(page, 12000)
  await expect(panel.getByRole('button', { name: sl.panel.numbers.editTotal })).toHaveCount(0)
  await expect(panel.getByRole('button', { name: sl.panel.numbers.editRemaining })).toHaveCount(0)
})

test('celular (390 px): o painel completo cabe sem rolagem lateral', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  await login(page)
  const panel = await openSale(page, 12000)
  await expect(panel.getByTestId('sale-numbers')).toBeVisible()
  const width = await page
    .getByTestId('side-panel')
    .evaluate((el) => (el.querySelector('.overflow-y-auto') as HTMLElement).scrollWidth)
  expect(width).toBeLessThanOrEqual(390)
  await context.close()
})
