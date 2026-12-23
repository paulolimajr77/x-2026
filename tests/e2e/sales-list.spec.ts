// Lista de vendas e planos acabando (tarefa 1.20) contra o Supabase LOCAL (ver login.spec.ts).
// Clínica e pessoas próprias, apagadas no fim: vendas de pacote e de plano no mês corrente,
// um perfil sem sales.finance_view, um sem sales.cancel, um sem sales.view e um "só os meus".
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember, atAnyHour } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const PASSWORD = 'senha-dev-local-123'
const s = ptPT.sales.list
const ORG = '19e20000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '19e20000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-lista-vendas',
  orgName: 'Clínica E2E Lista de Vendas',
  email: 'vendas-lista-admin.e2e@teste.local',
  password: PASSWORD,
  role: 'admin' as const,
}
const NO_MONEY = {
  userId: '19e20000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'vendas-lista-sem-dinheiro.e2e@teste.local',
  password: PASSWORD,
  role: 'Sem dinheiro' as const,
}
const NO_CANCEL = {
  userId: '19e20000-0000-4000-8000-000000000003',
  orgId: ORG,
  email: 'vendas-lista-sem-cancelar.e2e@teste.local',
  password: PASSWORD,
  role: 'Sem cancelar' as const,
}
const NO_VIEW = {
  userId: '19e20000-0000-4000-8000-000000000004',
  orgId: ORG,
  email: 'vendas-lista-sem-vendas.e2e@teste.local',
  password: PASSWORD,
  role: 'Sem vendas' as const,
}
const SOLO = {
  userId: '19e20000-0000-4000-8000-000000000005',
  orgId: ORG,
  email: 'vendas-lista-so-os-meus.e2e@teste.local',
  password: PASSWORD,
  role: 'Só os meus' as const,
}
const PROF = {
  userId: '19e20000-0000-4000-8000-000000000006',
  orgId: ORG,
  email: 'vendas-lista-prof.e2e@teste.local',
  password: PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Nuno',
  collaboratorType: 'health_professional' as const,
}

const PACKAGE = '19e20000-0000-4000-8000-0000000000e1'
const PLAN = '19e20000-0000-4000-8000-0000000000e2'
const ANA = '19e20000-0000-4000-8000-0000000000f1'
const BETO = '19e20000-0000-4000-8000-0000000000f2'
const SALE_PACKAGE = '19e20000-0000-4000-8000-0000000000d1'
const SALE_PLAN10 = '19e20000-0000-4000-8000-0000000000d2'
const SALE_PLAN40 = '19e20000-0000-4000-8000-0000000000d3'
const SALE_COLLEAGUE = '19e20000-0000-4000-8000-0000000000d4'

const eur = (cents: number) =>
  new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(cents / 100)

const today = `(now() at time zone 'Europe/Lisbon')::date`

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = any ($1::uuid[])', [
    [NO_MONEY.userId, NO_CANCEL.userId, NO_VIEW.userId, SOLO.userId, PROF.userId],
  ])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await db(
    `insert into public.roles (id, organization_id, name) values
       ('19e20000-0000-4000-8000-0000000000c1', $1, 'Sem dinheiro'),
       ('19e20000-0000-4000-8000-0000000000c2', $1, 'Sem cancelar'),
       ('19e20000-0000-4000-8000-0000000000c3', $1, 'Sem vendas'),
       ('19e20000-0000-4000-8000-0000000000c4', $1, 'Só os meus')`,
    [ORG],
  )
  await db(
    `insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
       ('19e20000-0000-4000-8000-0000000000c1', $1, 'sales.view', null),
       ('19e20000-0000-4000-8000-0000000000c1', $1, 'patients.view', 'team'),
       ('19e20000-0000-4000-8000-0000000000c2', $1, 'sales.view', null),
       ('19e20000-0000-4000-8000-0000000000c2', $1, 'sales.finance_view', null),
       ('19e20000-0000-4000-8000-0000000000c2', $1, 'sales.edit', null),
       ('19e20000-0000-4000-8000-0000000000c2', $1, 'patients.view', 'team'),
       ('19e20000-0000-4000-8000-0000000000c3', $1, 'patients.view', 'team'),
       ('19e20000-0000-4000-8000-0000000000c4', $1, 'sales.view', null),
       ('19e20000-0000-4000-8000-0000000000c4', $1, 'sales.finance_view', null),
       ('19e20000-0000-4000-8000-0000000000c4', $1, 'patients.view', 'own')`,
    [ORG],
  )
  await addTempPerson(NO_MONEY)
  await addTempPerson(NO_CANCEL)
  await addTempPerson(NO_VIEW)
  await addTempPerson(SOLO)
  await addTempPerson(PROF)

  await db(
    `insert into public.services
       (id, organization_id, name, duration_min, sells_single, sells_package, sells_plan,
        single_price_cents, plan_sessions_per_week)
     values
       ($1, $3, 'Fisioterapia', 30, true, true, false, 15000, null),
       ($2, $3, 'Plano Mensal', 30, true, false, true, 8000, 2)`,
    [PACKAGE, PLAN, ORG],
  )
  // Ana é do admin; Beto foi cadastrado pelo profissional (o "só os meus" não o vê).
  await db(
    `insert into public.patients (id, organization_id, full_name, created_by) values
       ($1, $3, 'Ana Pacote', $4),
       ($2, $3, 'Beto Colega', $5)`,
    [ANA, BETO, ORG, ADMIN.userId, PROF.userId],
  )
  // As vendas de plano da fixture têm valores soltos: o gatilho de preço (1.42) não vale aqui.
  await db('alter table public.sales disable trigger sales_check_pack')
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       plan_months, period_start, period_end, full_price_cents, discount_cents, total_cents,
       unit_price_cents, payment_mode, sold_on, client_request_id, service_pack_id)
     values
       ($1, $5, $6, $7, 'package', 5, null, null, null, 65000, 0, 65000, 13000, 'upfront', ${today},
        gen_random_uuid(), $10),
       ($2, $5, $8, $9, 'plan', 8, 1, ${today} - 30, ${today} + 10, 48000, 0, 48000, 6000,
        'upfront', ${today}, gen_random_uuid(), null),
       ($3, $5, $6, $9, 'plan', 10, 1, ${today} - 30, ${today} + 40, 40000, 0, 40000, 4000,
        'upfront', ${today}, gen_random_uuid(), null),
       ($4, $5, $8, $7, 'package', 4, null, null, null, 30000, 0, 30000, 7500, 'upfront', ${today},
        gen_random_uuid(), $11)`,
    [
      SALE_PACKAGE,
      SALE_PLAN10,
      SALE_PLAN40,
      SALE_COLLEAGUE,
      ORG,
      ANA,
      PACKAGE,
      BETO,
      PLAN,
      await addPack(ORG, PACKAGE, 5, 65000),
      await addPack(ORG, PACKAGE, 4, 30000),
    ],
  )
  await db('alter table public.sales enable trigger sales_check_pack')
  const salesCategory = `(select c.id from public.finance_categories c
     where c.organization_id = $1 and c.kind = 'income' and c.default_key = 'sales')`
  await db(
    `insert into public.finance_entries
       (organization_id, kind, description, amount_cents, due_date, category_id, status,
        paid_at, patient_id, sale_id)
     values
       ($1, 'income', 'Fisioterapia', 65000, ${today}, ${salesCategory}, 'pending', null, $2, $3),
       ($1, 'income', 'Plano Mensal', 40000, ${today}, ${salesCategory}, 'paid', now(), $2, $4)`,
    [ORG, ANA, SALE_PACKAGE, SALE_PLAN40],
  )
  // Uma sessão já realizada no pacote: sobram 4 de 5.
  await atAnyHour(ORG, () =>
    db(
      `insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, status, sale_id)
     values ($1, $2, $3, $4, now() - interval '2 days', 30, 'package', 'done', $5)`,
      [ORG, ANA, PACKAGE, PROF.userId, SALE_PACKAGE],
    ),
  )
})

test.afterAll(cleanup)

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 30_000 })
}

const panel = (page: Page) => page.getByTestId('side-panel')
const rows = (page: Page) => page.getByTestId('sale-row')
// Ações do painel da venda que moram no menu "…" (1.29).
async function panelMenu(page: Page, item: string) {
  await panel(page).getByRole('button', { name: ptPT.shell.moreActions }).click()
  await page.getByRole('menuitem').filter({ hasText: item }).click()
}

test('o mês mostra o Vendido, a venda de pacote e o saldo certo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto('/vendas')

  await expect(rows(page).first()).toBeVisible()
  await expect(page.getByTestId('sale-card-sold')).toContainText('830,00')
  const ana = rows(page).filter({ hasText: 'Ana Pacote' }).filter({ hasText: 'Fisioterapia' })
  await expect(ana).toContainText('4 restantes de 5')
  await expect(ana).toContainText(eur(65000))
})

test('o cartão "Em aberto" filtra e deixa as pagas de fora', async ({ page }) => {
  await login(page, ADMIN.email)
  await page.goto('/vendas')
  await page.getByTestId('sale-card-open').click()
  await expect(page).toHaveURL(/cartao=open/)
  // Só a que tem lançamento pendente; as duas sem lançamento são "Sem cobrança".
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).getByText(s.status.paid)).toHaveCount(0)
})

test('venda sem lançamento mostra "Sem cobrança"', async ({ page }) => {
  await login(page, ADMIN.email)
  await page.goto('/vendas')
  await expect(rows(page).filter({ hasText: 'Beto Colega' }).first()).toContainText(
    s.status.no_charge,
  )
})

test('a linha inteira abre o painel, no clique e no Enter', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto('/vendas')
  const ana = rows(page).filter({ hasText: 'Ana Pacote' }).filter({ hasText: 'Fisioterapia' })
  await ana.getByText('4 restantes de 5').click()
  await expect(panel(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await ana.focus()
  await page.keyboard.press('Enter')
  await expect(panel(page)).toBeVisible()
})

test('"Planos acabando" mostra quem termina em 10 dias e esconde o de 40', async ({ page }) => {
  await login(page, ADMIN.email)
  await page.goto('/vendas')
  await page.getByRole('button', { name: ptPT.shell.moreActions }).click()
  await page.getByRole('menuitem').filter({ hasText: s.ending.menuLabel }).click()
  await expect(page).toHaveURL(/\/vendas\/acabando/, { timeout: 20_000 })
  await expect(page.getByTestId('ending-row')).toHaveCount(1)
  await expect(page.getByTestId('ending-row')).toContainText('Beto Colega')
  await expect(page.getByTestId('ending-row')).toContainText(s.ending.ends)
})

test('cancelar: a janela não grava no primeiro clique e confirmar cancela a venda', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto('/vendas')
  const ana = rows(page).filter({ hasText: 'Ana Pacote' }).filter({ hasText: 'Fisioterapia' })
  await ana
    .getByRole('button', { name: s.table.openSale.replace('{service}', 'Fisioterapia') })
    .click()
  await expect(panel(page)).toBeVisible()

  await panelMenu(page, s.panel.cancelSale)
  const dialog = page.getByTestId('cancel-sale-dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: s.cancel.dismiss, exact: true }).click()
  await expect(dialog).toHaveCount(0)
  const before = await db<{ cancelled_at: string | null }>(
    'select cancelled_at from public.sales where id = $1',
    [SALE_PACKAGE],
  )
  expect(before[0].cancelled_at).toBeNull()

  await panelMenu(page, s.panel.cancelSale)
  await page
    .getByTestId('cancel-sale-dialog')
    .getByRole('button', { name: s.cancel.confirm })
    .click()
  await expect(panel(page)).toHaveCount(0, { timeout: 20_000 })
  await expect(
    rows(page).filter({ hasText: 'Ana Pacote' }).filter({ hasText: 'Fisioterapia' }),
  ).toContainText(s.status.cancelled, { timeout: 20_000 })
  const after = await db<{ cancelled_at: string | null }>(
    'select cancelled_at from public.sales where id = $1',
    [SALE_PACKAGE],
  )
  expect(after[0].cancelled_at).not.toBeNull()
})

test('sem sales.finance_view não há colunas de dinheiro nem valores nos cartões', async ({
  page,
}) => {
  await login(page, NO_MONEY.email)
  await page.goto('/vendas')
  await expect(page.getByRole('columnheader', { name: s.table.total })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: s.table.open })).toHaveCount(0)
  await expect(page.getByTestId('sale-card-sold')).toContainText(s.cards.hidden)
  await expect(page.getByTestId('sale-card-open')).toContainText(s.cards.hidden)
})

test('sem sales.view a página de vendas não existe', async ({ page }) => {
  await login(page, NO_VIEW.email)
  await page.goto('/vendas')
  await expect(page.getByRole('heading', { name: '404' })).toBeVisible()
})

test('sem sales.cancel o painel não oferece cancelar', async ({ page }) => {
  await login(page, NO_CANCEL.email)
  await page.goto('/vendas')
  await rows(page)
    .filter({ hasText: 'Ana Pacote' })
    .filter({ hasText: 'Plano Mensal' })
    .getByRole('button', { name: s.table.openSale.replace('{service}', 'Plano Mensal') })
    .click()
  await expect(panel(page)).toBeVisible()
  await panel(page).getByRole('button', { name: ptPT.shell.moreActions }).click()
  await expect(page.getByRole('menuitem').filter({ hasText: s.panel.menu.print })).toBeVisible()
  await expect(page.getByRole('menuitem').filter({ hasText: s.panel.cancelSale })).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('"só os meus" vê "Paciente restrito" e a busca pelo nome do colega não acha', async ({
  page,
}) => {
  await login(page, SOLO.email)
  await page.goto('/vendas')
  await expect(rows(page).filter({ hasText: s.restrictedPatient }).first()).toBeVisible()
  const search = page.getByRole('searchbox', { name: s.search.label })
  await search.fill('Beto')
  await page.getByRole('button', { name: s.search.submit }).click()
  await expect(page.getByTestId('empty-state')).toContainText(s.empty.noResultsTitle)
})

test('celular: sem rolagem horizontal e o painel abre', async ({ page }) => {
  // O cartão da clínica some no celular: entra na tela larga e só depois estreita.
  await login(page, ADMIN.email)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/vendas')
  await expect(rows(page).first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await rows(page)
    .filter({ hasText: 'Ana Pacote' })
    .filter({ hasText: 'Plano Mensal' })
    .getByRole('button', { name: s.table.openSale.replace('{service}', 'Plano Mensal') })
    .click()
  await expect(panel(page)).toBeVisible()
})
