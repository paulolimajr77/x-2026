// 1.26: categoria financeira, canal de origem e convénio só inativam depois da janela de
// confirmação. Clínica própria, Supabase LOCAL.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { accept, dismiss, expectConfirm } from './helpers/confirm'
import { db } from './helpers/db'
import { createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const ADMIN = {
  userId: '12600000-0000-4000-8000-000000000001',
  orgId: '12600000-0000-4000-8000-00000000000a',
  slug: 'e2e-confirmacao',
  orgName: 'Clínica E2E Confirmação',
  email: 'confirmacao.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const m = ptPT.patients
const f = ptPT.finance

test.beforeAll(async () => {
  await removeTempMember(ADMIN)
  await createTempMember(ADMIN)
})
test.afterAll(async () => {
  await removeTempMember(ADMIN)
})

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

async function openFullForm(page: Page) {
  await page.getByRole('button', { name: m.new }).first().click()
  await expect(page.getByTestId('patient-form')).toBeVisible()
  await page.getByTestId('patient-form').getByRole('button', { name: m.form.full }).click()
}

test('canal de origem: arquivar e reativar pedem confirmação', async ({ page }) => {
  await db(
    "insert into public.lead_channels (organization_id, name) values ($1, 'Panfleto Confirma')",
    [ADMIN.orgId],
  )
  await login(page)
  await page.goto('/pacientes')
  await openFullForm(page)
  await page.getByRole('button', { name: m.form.manageChannels }).click()
  const row = page.getByTestId('channels-panel').getByRole('listitem').filter({
    hasText: 'Panfleto Confirma',
  })
  await row.getByRole('button', { name: m.channels.archive, exact: true }).click()
  await expectConfirm(page, 'Panfleto Confirma')
  await dismiss(page)
  const [kept] = await db<{ archived_at: string | null }>(
    "select archived_at from public.lead_channels where name = 'Panfleto Confirma'",
  )
  expect(kept.archived_at).toBeNull()
  await row.getByRole('button', { name: m.channels.archive, exact: true }).click()
  await accept(page, ptPT.confirmations.channelArchive.yes)
  await expect(row.getByRole('button', { name: m.channels.restore })).toBeVisible()
  // Reativar também pede confirmação, com o nome do canal.
  const restore = row.getByRole('button', { name: m.channels.restore })
  await restore.click()
  await expectConfirm(page, 'Panfleto Confirma')
  await dismiss(page)
  await expect(restore).toBeFocused()
  const [stillArchived] = await db<{ archived_at: string | null }>(
    "select archived_at from public.lead_channels where name = 'Panfleto Confirma'",
  )
  expect(stillArchived.archived_at).not.toBeNull()
  await restore.click()
  await expectConfirm(page, 'Panfleto Confirma')
  await accept(page, ptPT.confirmations.channelRestore.yes)
  await expect(row.getByRole('button', { name: m.channels.archive, exact: true })).toBeVisible()
  const [back] = await db<{ archived_at: string | null }>(
    "select archived_at from public.lead_channels where name = 'Panfleto Confirma'",
  )
  expect(back.archived_at).toBeNull()
})

test('convénio: desativar e reativar pedem confirmação', async ({ page }) => {
  await db("insert into public.insurances (organization_id, name) values ($1, 'Seguro Confirma')", [
    ADMIN.orgId,
  ])
  await login(page)
  await page.goto('/pacientes')
  await openFullForm(page)
  await page.getByRole('button', { name: m.form.manageInsurances }).click()
  const row = page.getByTestId('insurances-panel').getByRole('listitem').filter({
    hasText: 'Seguro Confirma',
  })
  await row.getByTestId('insurance-menu').click()
  await page.getByRole('menuitem', { name: m.insurances.deactivate }).click()
  await expectConfirm(page, 'Seguro Confirma')
  await dismiss(page)
  await expect(row.getByTestId('insurance-menu')).toBeFocused()
  const [kept] = await db<{ active: boolean }>(
    "select active from public.insurances where name = 'Seguro Confirma'",
  )
  expect(kept.active).toBe(true)
  await row.getByTestId('insurance-menu').click()
  await page.getByRole('menuitem', { name: m.insurances.deactivate }).click()
  await accept(page, ptPT.confirmations.insuranceDeactivate.yes)
  await expect(row).toContainText(m.insurances.inactive)
  // Reativar também pede confirmação, com o nome do convénio.
  await row.getByTestId('insurance-menu').click()
  await page.getByRole('menuitem', { name: m.insurances.reactivate }).click()
  await expectConfirm(page, 'Seguro Confirma')
  await dismiss(page)
  await expect(row.getByTestId('insurance-menu')).toBeFocused()
  const [stillInactive] = await db<{ active: boolean }>(
    "select active from public.insurances where name = 'Seguro Confirma'",
  )
  expect(stillInactive.active).toBe(false)
  await row.getByTestId('insurance-menu').click()
  await page.getByRole('menuitem', { name: m.insurances.reactivate }).click()
  await expectConfirm(page, 'Seguro Confirma')
  await accept(page, ptPT.confirmations.insuranceRestore.yes)
  await expect(row).not.toContainText(m.insurances.inactive)
  const [activeAgain] = await db<{ active: boolean }>(
    "select active from public.insurances where name = 'Seguro Confirma'",
  )
  expect(activeAgain.active).toBe(true)
})

test('categoria financeira: arquivar e reativar pedem confirmação', async ({ page }) => {
  await login(page)
  await page.goto('/financeiro/lancamentos')
  await page.getByRole('button', { name: f.newIncome }).first().click()
  await page
    .getByTestId('side-panel')
    .last()
    .getByRole('button', { name: f.panel.manageCategories })
    .click()
  const categories = page.getByTestId('categories-panel')
  await page.getByRole('button', { name: f.categories.new, exact: true }).click()
  await categories.getByLabel(f.categories.name, { exact: true }).fill('Categoria Confirma')
  await categories.getByRole('button', { name: f.categories.save, exact: true }).click()
  const row = categories.getByRole('listitem').filter({ hasText: 'Categoria Confirma' })
  await row.getByTestId('category-menu').click()
  await page.getByRole('menuitem', { name: f.categories.archive }).click()
  await expectConfirm(page, 'Categoria Confirma')
  await dismiss(page)
  await expect(row.getByTestId('category-menu')).toBeFocused()
  const [kept] = await db<{ archived_at: string | null }>(
    "select archived_at from public.finance_categories where name = 'Categoria Confirma'",
  )
  expect(kept.archived_at).toBeNull()
  await row.getByTestId('category-menu').click()
  await page.getByRole('menuitem', { name: f.categories.archive }).click()
  await accept(page, ptPT.confirmations.categoryArchive.yes)
  await expect(row).toContainText(f.categories.archived)
  // Reativar também pede confirmação, com o nome da categoria.
  await row.getByTestId('category-menu').click()
  await page.getByRole('menuitem', { name: f.categories.reactivate }).click()
  await expectConfirm(page, 'Categoria Confirma')
  await dismiss(page)
  await expect(row.getByTestId('category-menu')).toBeFocused()
  const [stillArchived] = await db<{ archived_at: string | null }>(
    "select archived_at from public.finance_categories where name = 'Categoria Confirma'",
  )
  expect(stillArchived.archived_at).not.toBeNull()
  await row.getByTestId('category-menu').click()
  await page.getByRole('menuitem', { name: f.categories.reactivate }).click()
  await expectConfirm(page, 'Categoria Confirma')
  await accept(page, ptPT.confirmations.categoryRestore.yes)
  await expect(row).not.toContainText(f.categories.archived)
  const [restored] = await db<{ archived_at: string | null }>(
    "select archived_at from public.finance_categories where name = 'Categoria Confirma'",
  )
  expect(restored.archived_at).toBeNull()
})
