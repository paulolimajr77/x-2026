// Tarefa 1.29 contra o Supabase LOCAL com o seed (ver login.spec.ts): a ficha do paciente com
// linhas que abrem. Atendimento abre o painel do atendimento (clique e Enter); lançamento abre o
// painel do lançamento; venda abre o painel da venda; a aba Vendas mostra "Paga" e "Em aberto"
// (a mesma situação da lista de vendas); as recebidas ficam recolhidas com o total; imprimir abre
// a folha e fica registrado. Clínica própria; dados por SQL.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember, atAnyHour } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const r = ptPT.patients.record
const ORG = '1a290000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a290000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-ficha-links',
  orgName: 'Clínica E2E Ficha que abre',
  email: 'ficha-links-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Ficha',
}
const PROF = {
  userId: '1a290000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'ficha-links-prof.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional',
  fullName: 'Rita Prof',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '1a290000-0000-4000-8000-0000000000e1'
const PATIENT = '1a290000-0000-4000-8000-0000000000f1'
const SALE_OPEN = '1a290000-0000-4000-8000-0000000000d1'
const SALE_PAID = '1a290000-0000-4000-8000-0000000000d2'
const today = `(now() at time zone 'Europe/Lisbon')::date`
const eur = (cents: number) =>
  new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(cents / 100)

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [PROF.userId])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await addTempPerson(PROF)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents)
     values ($1, $2, 'Fisio Ficha', 30, true, true, 2000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Ana Ficha Links', '+351912290001')`,
    [PATIENT, ORG],
  )
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id,
       service_pack_id)
     values ($1, $3, $4, $5, 'package', 5, 10000, 0, 10000, 2000, 'installments', gen_random_uuid(), $6),
            ($2, $3, $4, $5, 'package', 3, 6000, 0, 6000, 2000, 'upfront', gen_random_uuid(), $7)`,
    [
      SALE_OPEN,
      SALE_PAID,
      ORG,
      PATIENT,
      SERVICE,
      await addPack(ORG, SERVICE, 5, 10000),
      await addPack(ORG, SERVICE, 3, 6000),
    ],
  )
  const category = `(select c.id from public.finance_categories c
    where c.organization_id = $1 and c.kind = 'income' and c.default_key = 'sales')`
  await db(
    `insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
       category_id, status, paid_at, patient_id, sale_id, installment_number, installment_count)
     values
       ($1, 'income', 'Fisio Ficha 1/2', 4000, ${today} - 10, ${category}, 'paid', now(), $2, $3, 1, 2),
       ($1, 'income', 'Fisio Ficha 2/2', 6000, ${today} + 20, ${category}, 'pending', null, $2, $3, 2, 2),
       ($1, 'income', 'Fisio Ficha pago', 6000, ${today} - 5, ${category}, 'paid', now(), $2, $4, null, null)`,
    [ORG, PATIENT, SALE_OPEN, SALE_PAID],
  )
  await atAnyHour(ORG, () =>
    db(
      `insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, status, sale_id)
     values ($1, $2, $3, $4, now() - interval '2 days', 30, 'package', 'done', $5)`,
      [ORG, PATIENT, SERVICE, PROF.userId, SALE_OPEN],
    ),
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

const rowsOf = (page: Page) => page.getByTestId('record-row')

test('Vendas da ficha: "Paga" e "Em aberto", e a linha abre o painel da venda', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto(`/pacientes/${PATIENT}?aba=sales`)
  await expect(rowsOf(page)).toHaveCount(2)
  await expect(rowsOf(page).filter({ hasText: r.status_sale_paid })).toHaveCount(1)
  await expect(rowsOf(page).filter({ hasText: r.status_sale_open })).toHaveCount(1)
  await expect(rowsOf(page).filter({ hasText: r.status_active })).toHaveCount(0)

  await rowsOf(page).filter({ hasText: r.status_sale_open }).click()
  const panel = page.getByTestId('sale-panel')
  await expect(panel).toBeVisible()
  // Os números chegam depois que o painel lê a venda.
  await expect(panel.getByTestId('sale-number-open')).toContainText(eur(6000), { timeout: 20_000 })
  await expect(panel.getByTestId('sale-number-received')).toContainText(eur(4000))
  await expect(panel.getByTestId('sale-number-total')).toContainText(eur(10000))
})

test('Atendimentos: a linha abre o painel do atendimento, também pelo Enter', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto(`/pacientes/${PATIENT}?aba=appointments`)
  await expect(rowsOf(page)).toHaveCount(1)
  await rowsOf(page).first().focus()
  await page.keyboard.press('Enter')
  const panel = page.getByTestId('side-panel')
  await expect(panel.getByRole('heading', { name: ptPT.agenda.panel.title })).toBeVisible()
  await panel.getByRole('button', { name: ptPT.agenda.panel.close }).first().click()
  await expect(panel).toHaveCount(0)
  // O foco volta à linha que abriu.
  await expect(rowsOf(page).first()).toBeFocused()
})

test('Financeiro: recebidas recolhidas com o total, e o pendente abre o lançamento', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto(`/pacientes/${PATIENT}?aba=finance`)
  const settled = page.getByTestId('group-settledTitle')
  await expect(settled).toContainText(`${r.paidTitle} · 2`)
  await expect(settled.getByTestId('group-total')).toContainText(eur(10000))
  // Recolhido: as linhas das recebidas não entram até abrir pela seta.
  await expect(settled.getByTestId('record-row')).toHaveCount(0)
  await settled.getByRole('button', { name: r.paidTitle }).click()
  await expect(settled.getByTestId('record-row')).toHaveCount(2)

  await page.getByTestId('group-upcomingTitle').getByTestId('record-row').first().click()
  await expect(
    page.getByTestId('side-panel').getByRole('heading', { name: ptPT.finance.panel.editIncome }),
    // O lançamento é lido ao abrir (a primeira leitura pode demorar).
  ).toBeVisible({ timeout: 20_000 })
})

test('Imprimir o relatório de vendas abre a folha e fica registrado', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  // Conta só as impressões deste teste: o registro sobrevive à clínica apagada de outra rodada.
  const started = (await db<{ now: string }>('select now()::text as now'))[0].now
  await page.goto(`/pacientes/${PATIENT}?aba=sales`)
  await page.getByRole('button', { name: ptPT.shell.moreActions, exact: true }).click()
  const [sheet] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('menuitem').filter({ hasText: r.print_sales }).click(),
  ])
  await sheet.waitForLoadState()
  await expect(sheet.getByTestId('print-sheet')).toContainText('Ana Ficha Links', {
    timeout: 30_000,
  })
  await expect(sheet.getByTestId('print-sheet')).toContainText(r.status_sale_paid)
  // O título da folha (e da aba/PDF) é o nome do documento, não o do botão "Imprimir …".
  const sheetTitle = r.sheet_sales.replace('{patient}', 'Ana Ficha Links')
  await expect(sheet.getByTestId('print-sheet').getByRole('heading', { level: 1 })).toHaveText(
    sheetTitle,
  )
  await expect(sheet).toHaveTitle(sheetTitle)
  const logged = await db<{ n: string }>(
    `select count(*) as n from app.audit_log
      where organization_id = $1 and action = 'print' and metadata->>'event' = 'patient.sales'
        and occurred_at >= $2::timestamptz`,
    [ORG, started],
  )
  expect(Number(logged[0].n)).toBe(1)
})
