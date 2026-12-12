// 1.41-4: parcela de venda travada no Financeiro (valor só leitura, sem eliminar, atalho "Ver
// venda"); reabrir um recebimento pede o motivo e respeita o prazo da clínica (Configurações ›
// Pagamentos). Só roda no CI. Clínica própria e temporária; dados por SQL; datas relativas a hoje.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const f = ptPT.finance
const ORG = '1a41b000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a41b000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-parcela-travada',
  orgName: 'Clínica E2E Parcela travada',
  email: 'parcela-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Parcela',
}
const FINANCE_ROLE = 'Financeiro 1.41'
const FINANCE = {
  userId: '1a41b000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'parcela-financeiro.e2e@teste.local',
  password: DEV_PASSWORD,
  role: FINANCE_ROLE,
  fullName: 'Fábio Financeiro',
}
// Configura as formas de pagamento (clinic_settings.payment_methods_edit) sem ser Administrador:
// o prazo de reabrir é só do Administrador (09/12).
const PAYMENTS_ROLE = 'Pagamentos 1.41'
const PAYMENTS = {
  userId: '1a41b000-0000-4000-8000-000000000003',
  orgId: ORG,
  email: 'parcela-pagamentos.e2e@teste.local',
  password: DEV_PASSWORD,
  role: PAYMENTS_ROLE,
  fullName: 'Paula Pagamentos',
}
const SERVICE = '1a41b000-0000-4000-8000-0000000000e1'
const PATIENT = '1a41b000-0000-4000-8000-0000000000f1'
const SALE = '1a41b000-0000-4000-8000-0000000000d1'
const E_SALE = '1a41b000-0000-4000-8000-0000000000c1'
const E_FREE = '1a41b000-0000-4000-8000-0000000000c2'
const E_RECENT = '1a41b000-0000-4000-8000-0000000000c3'
const E_OLD = '1a41b000-0000-4000-8000-0000000000c4'

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [FINANCE.userId])
  await db('delete from auth.users where id = $1', [PAYMENTS.userId])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  // Perfil que lê e edita o financeiro, sem ser Administrador.
  await db(
    `with r as (insert into public.roles (organization_id, name) values ($1, $2) returning id)
     insert into public.role_permissions (role_id, organization_id, permission_key)
     select r.id, $1, k from r, unnest(array['finance.view', 'finance.edit']) k`,
    [ORG, FINANCE_ROLE],
  )
  await addTempPerson(FINANCE)
  await db(
    `with r as (insert into public.roles (organization_id, name) values ($1, $2) returning id)
     insert into public.role_permissions (role_id, organization_id, permission_key)
     select r.id, $1, k from r,
       unnest(array['clinic_settings.payment_methods_view', 'clinic_settings.payment_methods_edit']) k`,
    [ORG, PAYMENTS_ROLE],
  )
  await addTempPerson(PAYMENTS)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents) values ($1, $2, 'Fisio Parcela', 30, true, true, 2000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Maria Parcela Teste', '+351912411002')`,
    [PATIENT, ORG],
  )
  const pack = await addPack(ORG, SERVICE, 3, 6000)
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
       client_request_id, service_pack_id)
     values ($1, $2, $3, $4, 'package', 3, 6000, 0, 6000, 2000, 'installments',
       gen_random_uuid(), $5)`,
    [SALE, ORG, PATIENT, SERVICE, pack],
  )
  const income = `(select id from public.finance_categories
                    where organization_id = $1 and kind = 'income' order by created_at limit 1)`
  const today = `(now() at time zone 'Europe/Lisbon')::date`
  await db(
    `insert into public.finance_entries (id, organization_id, kind, description, amount_cents,
       due_date, category_id, patient_id, sale_id)
     values ($2, $1, 'income', 'Parcela da venda 1/2', 3000, ${today}, ${income}, $3, $4)`,
    [ORG, E_SALE, PATIENT, SALE],
  )
  await db(
    `insert into public.finance_entries (id, organization_id, kind, description, amount_cents,
       due_date, category_id)
     values ($2, $1, 'income', 'Receita avulsa pendente', 2500, ${today}, ${income})`,
    [ORG, E_FREE],
  )
  // Recebidas: uma há 2 dias (dentro do prazo de 7) e outra há 25 (fora do prazo de 7).
  for (const [id, description, days] of [
    [E_RECENT, 'Receita recebida recente', 2],
    [E_OLD, 'Receita recebida antiga', 25],
  ] as const) {
    await db(
      `insert into public.finance_entries (id, organization_id, kind, description, amount_cents,
         due_date, category_id, status, paid_at, paid_method)
       values ($2, $1, 'income', $3, 1000, ${today}, ${income}, 'paid',
         now() - make_interval(days => $4::int), 'cash')`,
      [ORG, id, description, days],
    )
  }
})
test.afterAll(cleanup)

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

const entry = (page: Page, text: string) =>
  page.getByTestId('finance-entry').filter({ hasText: text })
const menuOf = (page: Page, text: string) => entry(page, text).getByTestId('entry-menu')
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })
/** Os recebidos começam recolhidos: abre o grupo. */
const openReceived = (page: Page) =>
  page
    .getByTestId('column-income')
    .getByRole('button', { name: /Recebidos/ })
    .click()
const stored = (id: string) =>
  db<{ status: string; amount_cents: string; reason: string | null }>(
    `select status, amount_cents, to_jsonb(e)->>'reopen_reason' as reason
       from public.finance_entries e where id = $1 and organization_id = $2`,
    [id, ORG],
  ).then((rows) => rows[0])

test('parcela de venda: valor só leitura, aviso, "Ver venda" e sem eliminar', async ({ page }) => {
  await login(page, ADMIN.email)
  await page.goto('/financeiro/lancamentos')
  await menuOf(page, 'Parcela da venda 1/2').click()
  await expect(item(page, f.item.viewSale)).toBeVisible()
  await expect(item(page, f.item.edit)).toBeVisible()
  await expect(page.getByRole('menuitem', { name: f.item.delete, exact: true })).toHaveCount(0)

  await item(page, f.item.edit).click()
  const panel = page.getByTestId('side-panel')
  await expect(panel.locator('input[name="amount"]')).not.toBeEditable()
  await expect(panel).toContainText(f.panel.saleLocked)
  // Aparência e acessibilidade de campo travado: readonly, aria-readonly, fundo apagado e ajuda ligada.
  const amount = panel.locator('input[name="amount"]')
  await expect(amount).toHaveAttribute('readonly', '')
  await expect(amount).toHaveAttribute('aria-readonly', 'true')
  await expect(amount).toHaveClass(/bg-muted/)
  const describedBy = await amount.getAttribute('aria-describedby')
  expect(describedBy).toBeTruthy()
  const help = panel.locator(`[id="${describedBy!.split(' ')[0]}"]`)
  await expect(help).toContainText(f.panel.saleLocked)
  expect(Number((await stored(E_SALE)).amount_cents)).toBe(3000)
})

test('lançamento avulso pendente continua livre: valor editável e eliminar no menu', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto('/financeiro/lancamentos')
  await menuOf(page, 'Receita avulsa pendente').click()
  await expect(item(page, f.item.delete)).toBeVisible()
  await item(page, f.item.edit).click()
  const panel = page.getByTestId('side-panel')
  await expect(panel.locator('input[name="amount"]')).toBeEditable()
  await expect(panel).not.toContainText(f.panel.saleLocked)
})

test('voltar a pendente pede o motivo e o grava', async ({ page }) => {
  await login(page, ADMIN.email)
  await page.goto('/financeiro/lancamentos')
  await openReceived(page)
  await menuOf(page, 'Receita recebida recente').click()
  await item(page, f.item.reopen).click()
  const dialog = page.getByTestId('center-dialog')
  const confirm = dialog.getByRole('button', { name: f.reopen.confirm, exact: true })
  // Sem motivo não confirma.
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel(f.reopen.reason).fill('Valor lançado errado')
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(dialog).toHaveCount(0)
  const row = await stored(E_RECENT)
  expect(row.status).toBe('pending')
  expect(row.reason).toBe('Valor lançado errado')
})

test('fora do prazo de 7 dias só o Administrador reabre; o botão do financeiro fica desligado', async ({
  page,
}) => {
  await login(page, FINANCE.email)
  await page.goto('/financeiro/lancamentos')
  await openReceived(page)
  await menuOf(page, 'Receita recebida antiga').click()
  await expect(item(page, f.item.reopen)).toBeDisabled()
  await expect(page.getByText(f.reopen.windowClosed.replace('{days}', '7'))).toBeVisible()
  expect((await stored(E_OLD)).status).toBe('paid')
})

test('o prazo é da clínica: o Administrador muda em Pagamentos e o financeiro passa a reabrir', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto('/configuracoes/pagamentos')
  const days = ptPT.paymentSettings.reopenDays
  await page.getByLabel(days.label).fill('30')
  await page.getByRole('button', { name: days.save, exact: true }).click()
  await expect
    .poll(
      async () =>
        (
          await db<{ days: number }>(
            'select entry_reopen_days as days from public.org_settings where organization_id = $1',
            [ORG],
          )
        )[0].days,
    )
    .toBe(30)

  await page.context().clearCookies()
  await login(page, FINANCE.email)
  await page.goto('/financeiro/lancamentos')
  await openReceived(page)
  await menuOf(page, 'Receita recebida antiga').click()
  await expect(item(page, f.item.reopen)).toBeEnabled()
  await item(page, f.item.reopen).click()
  const dialog = page.getByTestId('center-dialog')
  await dialog.getByLabel(f.reopen.reason).fill('Estorno combinado com o paciente')
  await dialog.getByRole('button', { name: f.reopen.confirm, exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect((await stored(E_OLD)).status).toBe('pending')
})

test('o prazo de reabrir só é editável para o Administrador: quem configura pagamentos vê só leitura', async ({
  page,
}) => {
  const days = ptPT.paymentSettings.reopenDays
  await login(page, PAYMENTS.email)
  await page.goto('/configuracoes/pagamentos')
  const card = page.getByTestId('reopen-days')
  await expect(card.getByLabel(days.label)).toBeVisible()
  await expect(card.getByLabel(days.label)).toBeDisabled()
  await expect(card.getByRole('button', { name: days.save, exact: true })).toHaveCount(0)

  await page.context().clearCookies()
  await login(page, ADMIN.email)
  await page.goto('/configuracoes/pagamentos')
  await expect(card.getByLabel(days.label)).toBeEnabled()
  await expect(card.getByRole('button', { name: days.save, exact: true })).toBeVisible()
})
