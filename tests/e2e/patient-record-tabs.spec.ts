// Tarefa 1.37b contra o Supabase LOCAL: as abas da ficha num cartão. As abas ocupam a largura;
// o Financeiro vira faixas (Vencidas, A vencer, Pagas) com as recebidas recolhidas; a linha vencida
// mostra o atraso e abre "Editar receita" pelo clique e pelo Enter, devolvendo o foco; Vendas usa o
// mesmo cartão; no celular não há rolagem lateral; paciente sem lançamentos mostra "Nenhum lançamento".
// Clínica própria; dados por SQL.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const r = ptPT.patients.record
const ORG = '1a3b0000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a3b0000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-ficha-abas',
  orgName: 'Clínica E2E Ficha em abas',
  email: 'ficha-abas-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Abas',
}
const SERVICE = '1a3b0000-0000-4000-8000-0000000000e1'
const PATIENT = '1a3b0000-0000-4000-8000-0000000000f1'
const EMPTY_PATIENT = '1a3b0000-0000-4000-8000-0000000000f2'
const today = `(now() at time zone 'Europe/Lisbon')::date`
const eur = (cents: number) =>
  new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(cents / 100)

const noSidewaysScroll = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(0)

async function login(page: Page) {
  // O nome da clínica some no celular: entra no tamanho de computador e volta ao do teste.
  const size = page.viewportSize()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 30_000 })
  await page.setViewportSize(size ?? { width: 1440, height: 900 })
}

async function cleanup() {
  await removeTempMember(ADMIN)
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents)
     values ($1, $2, 'Fisio Abas', 30, true, true, 2000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $3, 'Ana Ficha Abas', '+351912370001'),
            ($2, $3, 'Bia Sem Lançamentos', '+351912370002')`,
    [PATIENT, EMPTY_PATIENT, ORG],
  )
  // Venda de pacote só com pack ativo do serviço (1.33).
  await db(
    `insert into public.sales (organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id,
       service_pack_id)
     values ($1, $2, $3, 'package', 3, 6000, 0, 6000, 2000, 'upfront', gen_random_uuid(), $4),
            ($1, $2, $3, 'package', 5, 10000, 0, 10000, 2000, 'upfront', gen_random_uuid(), $5)`,
    [
      ORG,
      PATIENT,
      SERVICE,
      await addPack(ORG, SERVICE, 3, 6000),
      await addPack(ORG, SERVICE, 5, 10000),
    ],
  )
  const category = `(select c.id from public.finance_categories c
    where c.organization_id = $1 and c.kind = 'income' and c.default_key = 'sales')`
  // Uma vencida (dez dias atrás), duas pagas e nenhuma a vencer.
  await db(
    `insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
       category_id, status, paid_at, patient_id)
     values
       ($1, 'income', 'Fisio Abas vencida', 4000, ${today} - 10, ${category}, 'pending', null, $2),
       ($1, 'income', 'Fisio Abas paga 1', 6000, ${today} - 5, ${category}, 'paid', now(), $2),
       ($1, 'income', 'Fisio Abas paga 2', 5000, ${today} - 40, ${category}, 'paid', now(), $2)`,
    [ORG, PATIENT],
  )
})

test.afterAll(cleanup)

test('as abas ocupam a largura, com texto centrado e alvo de 44 px', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto(`/pacientes/${PATIENT}`)
  const tabs = page.getByRole('navigation', { name: r.tabs })
  await expect(tabs.getByRole('link')).toHaveText([r.tab_appointments, r.tab_finance, r.tab_sales])
  const nav = await tabs.boundingBox()
  expect(nav).not.toBeNull()
  const boxes = await tabs.getByRole('link').evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.getBoundingClientRect()
      const style = getComputedStyle(node)
      return {
        left: box.left,
        right: box.right,
        width: box.width,
        height: box.height,
        justify: style.justifyContent,
      }
    }),
  )
  for (const box of boxes) {
    expect(box.width).toBeGreaterThanOrEqual(111.5)
    expect(box.height).toBeGreaterThanOrEqual(43.5)
    expect(box.justify).toBe('center')
  }
  // A primeira começa e a última termina na barra: as abas ocupam a largura toda.
  expect(Math.abs(boxes[0].left - nav!.x)).toBeLessThanOrEqual(2)
  expect(Math.abs(boxes[boxes.length - 1].right - (nav!.x + nav!.width))).toBeLessThanOrEqual(2)
})

test('Financeiro em faixas: sem "A vencer", vencida com o atraso e Pagas recolhidas', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto(`/pacientes/${PATIENT}?aba=finance`)

  // Nenhum pendente futuro: a faixa "A vencer" não aparece.
  await expect(page.getByTestId('group-upcomingTitle')).toHaveCount(0)

  const overdue = page.getByTestId('group-overdueTitle')
  await expect(overdue.getByRole('heading')).toContainText(`${r.overdueTitle} · 1`)
  await expect(overdue.getByTestId('record-row')).toHaveCount(1)
  // A mensagem é a de finance.item.dueBadge: pt-BR diz "Vencido há", pt-PT diz "Venceu há".
  await expect(overdue.getByTestId('record-row')).toContainText(/Venc(ido|eu) há 10 dias/)
  await expect(overdue.getByTestId('group-total')).toContainText(eur(4000))

  const paid = page.getByTestId('group-settledTitle')
  await expect(paid.getByRole('heading')).toContainText(`${r.paidTitle} · 2`)
  await expect(paid.getByTestId('group-total')).toContainText(eur(11000))
  // Recolhidas de fábrica: as linhas só entram depois da seta.
  const arrow = paid.getByRole('button', { name: r.paidTitle })
  await expect(arrow).toHaveAttribute('aria-expanded', 'false')
  await expect(paid.getByTestId('record-row')).toHaveCount(0)
  await arrow.click()
  await expect(arrow).toHaveAttribute('aria-expanded', 'true')
  await expect(paid.getByTestId('record-row')).toHaveCount(2)
  await expect(paid.getByTestId('record-row').first()).toContainText(/Recebido em/)
})

test('a linha vencida abre "Editar receita" pelo Enter e devolve o foco', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto(`/pacientes/${PATIENT}?aba=finance`)
  const row = page.getByTestId('group-overdueTitle').getByTestId('record-row').first()
  await row.focus()
  await page.keyboard.press('Enter')
  const panel = page.getByTestId('side-panel')
  await expect(
    panel.getByRole('heading', { name: ptPT.finance.panel.editIncome }),
    // O lançamento é lido ao abrir (a primeira leitura pode demorar).
  ).toBeVisible({ timeout: 20_000 })
  await panel.getByRole('button', { name: ptPT.finance.entry.close }).first().click()
  await expect(panel).toHaveCount(0)
  await expect(row).toBeFocused()
})

test('Vendas no cartão: "N vendas", "Nova venda" e a tabela do desenho', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto(`/pacientes/${PATIENT}?aba=sales`)
  await expect(page.getByTestId('tab-count')).toHaveText('2 vendas')
  await expect(page.getByRole('button', { name: ptPT.patients.newSale, exact: true })).toBeVisible()
  await expect(page.getByRole('table', { name: r.tab_sales }).getByRole('columnheader')).toHaveText(
    [/^Data/, r.colService, r.colSeller, r.colValue, r.colStatus],
  )
  await expect(page.getByTestId('record-row')).toHaveCount(2)
})

test('paciente sem lançamentos mostra "Nenhum lançamento"', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto(`/pacientes/${EMPTY_PATIENT}?aba=finance`)
  await expect(page.getByText(r.noEntries, { exact: true })).toBeVisible()
})

test('no celular as três abas não rolam para o lado', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page)
  for (const tab of ['appointments', 'finance', 'sales'] as const) {
    await page.goto(`/pacientes/${PATIENT}?aba=${tab}`)
    await expect(page.getByTestId('record-header')).toBeVisible()
    await noSidewaysScroll(page)
  }
})
