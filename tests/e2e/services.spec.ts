// Serviços (tarefa 1.5) contra o Supabase LOCAL com o seed (ver login.spec.ts).
import { expect, test, type Page } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { accept, dismiss, expectConfirm } from './helpers/confirm'

// Os testes mexem nos serviços das duas clínicas do seed: um de cada vez.
test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG_PT = '0b000000-0000-4000-8000-000000000002'
const ORG_BR = '0b000000-0000-4000-8000-000000000001'

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

// Começa sem serviços (como postgres, só no banco local). Faixas e vigências saem por cascata.
test.beforeEach(async () => {
  await db('delete from public.services where organization_id in ($1, $2)', [ORG_PT, ORG_BR])
})

type Msgs = typeof ptPT.services

/** Passos 1 e 2 do assistente: nome, duração e as formas de venda marcadas. */
async function fillBasicsAndSell(
  page: Page,
  m: Msgs,
  opts: { name: string; minutes: string; package?: boolean; plan?: boolean },
) {
  const dialog = page.getByTestId('service-dialog')
  await page.getByRole('button', { name: m.new }).first().click()
  await expect(dialog).toBeVisible()
  await dialog.getByLabel(m.fields.name).fill(opts.name)
  await dialog.getByLabel(m.fields.duration, { exact: true }).fill(opts.minutes)
  await dialog.getByRole('button', { name: m.wizard.next }).click()
  if (opts.package)
    await dialog.getByRole('checkbox', { name: m.fields.sell.package.title }).check()
  if (opts.plan) await dialog.getByRole('checkbox', { name: m.fields.sell.plan.title }).check()
  await dialog.getByRole('button', { name: m.wizard.next }).click()
}

test('admin.pt cria Fisioterapia com avulso e pacote por faixas, isenta de IVA, e a lista mostra os valores', async ({
  page,
}) => {
  const m = ptPT.services
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/servicos')
  await expect(page.getByTestId('empty-state')).toBeVisible()

  await fillBasicsAndSell(page, m, { name: 'Fisioterapia', minutes: '60', package: true })
  const dialog = page.getByTestId('service-dialog')

  // Passo 3: "150" vale 150,00 (não 1,50) e as faixas aparecem com a conta ao vivo.
  await dialog.getByLabel(m.fields.singlePrice, { exact: true }).fill('150')
  await dialog.getByRole('switch', { name: m.fields.discountToggle }).check()
  await dialog.getByRole('button', { name: m.fields.tierAdd }).click()
  await dialog.getByTestId('tier-0').getByLabel(m.fields.tierFrom).fill('5')
  await dialog.getByTestId('tier-0').getByLabel(m.fields.tierPrice).fill('130')
  await dialog.getByRole('button', { name: m.fields.tierAdd }).click()
  await dialog.getByTestId('tier-1').getByLabel(m.fields.tierFrom).fill('10')
  await dialog.getByTestId('tier-1').getByLabel(m.fields.tierPrice).fill('110')
  await expect(dialog.getByTestId('tier-0')).toContainText(/650,00\s€/)
  await expect(dialog.getByTestId('tier-0')).toContainText(/100,00\s€/)
  await expect(dialog.getByTestId('summary')).toContainText(/1100,00\s€|1\s?100,00\s€/)

  // Em Portugal o IVA é obrigatório: sem escolher, não avança.
  await dialog.getByRole('button', { name: m.wizard.next }).click()
  await expect(dialog.getByText(ptPT.services.errors.vatRequired)).toBeVisible()
  await dialog.getByRole('radio', { name: m.fields.vatExempt }).check()
  await dialog.getByLabel(m.fields.vatReason).fill('Isento de IVA (saúde)')
  // Passo 4 (1.10d): ninguém marcado = todos os profissionais fazem.
  await dialog.getByRole('button', { name: m.wizard.next }).click()
  await expect(dialog.getByText(m.fields.professionals.everyone)).toBeVisible()
  await dialog.getByRole('button', { name: m.wizard.create }).click()
  await expect(dialog).toHaveCount(0)

  const row = page.getByTestId('service-row-Fisioterapia')
  await expect(row).toContainText('60 min')
  await expect(row).toContainText(/150,00\s€/)
  await expect(row).toContainText(/130,00\s€\sa partir de 5/)

  const [svc] = await db<{
    single_price_cents: string
    sells_package: boolean
    vat_mode: string
    vat_exemption_reason: string
    duration_min: number
  }>(
    `select single_price_cents::text, sells_package, vat_mode, vat_exemption_reason, duration_min
       from public.services where organization_id = $1 and name = 'Fisioterapia'`,
    [ORG_PT],
  )
  expect(svc).toEqual({
    single_price_cents: '15000',
    sells_package: true,
    vat_mode: 'exempt',
    vat_exemption_reason: 'Isento de IVA (saúde)',
    duration_min: 60,
  })
  const tiers = await db<{ min_qty: number; unit_price_cents: string }>(
    `select t.min_qty, t.unit_price_cents::text
       from public.service_package_tiers t
       join public.services s on s.id = t.service_id
      where s.organization_id = $1 order by t.min_qty`,
    [ORG_PT],
  )
  expect(tiers).toEqual([
    { min_qty: 5, unit_price_cents: '13000' },
    { min_qty: 10, unit_price_cents: '11000' },
  ])
})

test('faixa com valor igual ou maior que o avulso é recusada na tela, sem gravar', async ({
  page,
}) => {
  const m = ptPT.services
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/servicos')
  await fillBasicsAndSell(page, m, { name: 'Pilates', minutes: '50', package: true })
  const dialog = page.getByTestId('service-dialog')
  await dialog.getByLabel(m.fields.singlePrice, { exact: true }).fill('150')
  await dialog.getByRole('switch', { name: m.fields.discountToggle }).check()
  await dialog.getByRole('button', { name: m.fields.tierAdd }).click()
  await dialog.getByTestId('tier-0').getByLabel(m.fields.tierFrom).fill('5')
  await dialog.getByTestId('tier-0').getByLabel(m.fields.tierPrice).fill('150')
  await dialog.getByRole('radio', { name: m.fields.vatExempt }).check()
  await dialog.getByLabel(m.fields.vatReason).fill('Isento')
  await dialog.getByRole('button', { name: m.wizard.next }).click()
  await expect(dialog.getByText(m.errors.tierNotLower)).toBeVisible()
  const [{ n }] = await db<{ n: string }>(
    'select count(*)::text as n from public.services where organization_id = $1',
    [ORG_PT],
  )
  expect(n).toBe('0')
})

test('fechar o assistente com algo preenchido pergunta se descarta', async ({ page }) => {
  const m = ptPT.services
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/servicos')
  await page.getByRole('button', { name: m.new }).first().click()
  const dialog = page.getByTestId('service-dialog')
  await dialog.getByLabel(m.fields.name).fill('Rascunho')
  await dialog.getByRole('button', { name: m.edit.cancel }).click()

  const discard = page.getByTestId('discard-dialog')
  await expect(discard.getByText(m.wizard.discardTitle)).toBeVisible()
  await discard.getByRole('button', { name: m.wizard.keepEditing }).click()
  await expect(page.getByTestId('service-dialog').getByLabel(m.fields.name)).toHaveValue('Rascunho')

  await page.getByTestId('service-dialog').getByRole('button', { name: m.edit.cancel }).click()
  await page.getByTestId('discard-dialog').getByRole('button', { name: m.wizard.discard }).click()
  await expect(page.getByTestId('service-dialog')).toHaveCount(0)
  await expect(page.getByTestId('empty-state')).toBeVisible()
})

test('admin.br cria plano mensal em reais, sem campo de IVA, e a lista mostra o valor por mês', async ({
  page,
}) => {
  const m = ptBR.services
  await login(page, 'admin.br@teste.local')
  await page.goto('/configuracoes/servicos')
  await fillBasicsAndSell(page, m, { name: 'Pilates mensal', minutes: '50', plan: true })
  const dialog = page.getByTestId('service-dialog')
  await expect(dialog.getByTestId('vat-block')).toHaveCount(0)
  await dialog.getByLabel(m.fields.singlePrice, { exact: true }).fill('100')
  await dialog.getByLabel(m.fields.monthly, { exact: true }).fill('480')
  await dialog.getByRole('button', { name: m.fields.termsSuggest }).click()
  await dialog.getByRole('button', { name: m.wizard.next }).click()
  await dialog.getByRole('button', { name: m.wizard.create }).click()
  await expect(dialog).toHaveCount(0)

  const row = page.getByTestId('service-row-Pilates mensal')
  await expect(row).toContainText(/R\$\s100,00/)
  await expect(row).toContainText(/R\$\s480,00\/mês/)

  const terms = await db<{ months: number; monthly_price_cents: string }>(
    `select t.months, t.monthly_price_cents::text
       from public.service_plan_terms t join public.services s on s.id = t.service_id
      where s.organization_id = $1 order by t.months`,
    [ORG_BR],
  )
  expect(terms).toEqual([
    { months: 1, monthly_price_cents: '48000' },
    { months: 3, monthly_price_cents: '45600' },
    { months: 6, monthly_price_cents: '43200' },
    { months: 12, monthly_price_cents: '40800' },
  ])
  const [svc] = await db<{ vat_mode: string | null }>(
    'select vat_mode from public.services where organization_id = $1',
    [ORG_BR],
  )
  expect(svc.vat_mode).toBeNull()
})

test('editar: muda o preço e inativa pelo menu "…"; o filtro Inativos mostra o serviço', async ({
  page,
}) => {
  const m = ptPT.services
  await db(
    `insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents, vat_mode, vat_exemption_reason)
     values ($1, 'Avaliação', 60, true, 25000, 'exempt', 'Saúde')`,
    [ORG_PT],
  )
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/servicos')
  await page.getByTestId('service-row-Avaliação').click()
  const dialog = page.getByTestId('service-dialog')
  await expect(dialog.getByTestId('service-status-badge')).toHaveText(m.status.active)
  await dialog.getByRole('tab', { name: m.edit.tabs.values }).click()
  await dialog.getByLabel(m.fields.singlePrice, { exact: true }).fill('260,50')
  await dialog.getByRole('button', { name: m.edit.save }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId('service-row-Avaliação')).toContainText(/260,50\s€/)

  await page.getByTestId('service-row-Avaliação').click()
  await page.getByRole('button', { name: m.edit.menu }).click()
  await page.getByRole('menuitem', { name: m.edit.inactivate }).click()
  await expectConfirm(page, 'Avaliação')
  await dismiss(page)
  await expect(page.getByTestId('service-dialog')).toBeVisible()
  await page.getByRole('button', { name: m.edit.menu }).click()
  await page.getByRole('menuitem', { name: m.edit.inactivate }).click()
  await accept(page, ptPT.confirmations.serviceInactivate.yes)
  await expect(page.getByTestId('service-dialog')).toHaveCount(0)
  await page.getByRole('button', { name: /^Inativos/ }).click()
  await expect(page.getByTestId('service-row-Avaliação')).toContainText(m.status.inactive)
  const [{ status }] = await db<{ status: string }>(
    "select status from public.services where organization_id = $1 and name = 'Avaliação'",
    [ORG_PT],
  )
  expect(status).toBe('inactive')
})

test('prof.pt não acessa /configuracoes/servicos (404)', async ({ page }) => {
  await login(page, 'prof.pt@teste.local')
  const res = await page.goto('/configuracoes/servicos')
  expect(res?.status()).toBe(404)
})
