// Ficha do paciente (tarefa 1.11) contra o Supabase LOCAL com o seed (ver login.spec.ts).
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'

test.describe.configure({ mode: 'serial' })

const ORG_PT = '0b000000-0000-4000-8000-000000000002'
const ID = '1b110000-0000-4000-8000-000000000001'
const m = ptPT.patients.record

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill('admin.pt@teste.local')
  await page.locator('input[type="password"]').fill('senha-dev-local-123')
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

const clean = () =>
  db('delete from public.patients where organization_id = $1 and id = $2', [ORG_PT, ID])
test.beforeAll(async () => {
  await clean()
  await db(
    'insert into public.patients (id, organization_id, full_name, tax_id, phone_e164) values ($1, $2, $3, $4, $5)',
    [ID, ORG_PT, 'Maria Ficha', '123456789', '+351912000111'],
  )
})
test.afterAll(clean)

test('a ficha mostra os 4 quadros, revela o NIF e regista a leitura', async ({ page }) => {
  await login(page)
  await page.goto(`/pacientes/${ID}`)
  await expect(page.getByRole('heading', { name: 'Maria Ficha' })).toBeVisible()
  const cards = page.getByTestId('record-cards')
  for (const title of [m.cardNext, m.cardRemaining, m.cardLastVisit, m.cardFinance]) {
    await expect(cards.getByText(title, { exact: true })).toBeVisible()
  }
  await expect(page.getByTestId('tax-id')).toHaveText('***456***')
  expect(await page.content()).not.toContain('123456789')
  await page.getByRole('button', { name: m.reveal }).click()
  await expect(page.getByTestId('tax-id')).toHaveText('123456789')
  const log = await db(
    "select 1 from app.audit_log where organization_id = $1 and entity = 'patient.tax_id' and entity_id = $2",
    [ORG_PT, ID],
  )
  expect(JSON.stringify(log)).toContain('1')
  for (const tab of [m.tab_finance, m.tab_sales, m.tab_appointments]) {
    await page.getByRole('link', { name: tab, exact: true }).last().click()
    await expect(page.getByText(m.empty)).toBeVisible()
  }
})

test('inativa, ativa e exclui o paciente', async ({ page }) => {
  await login(page)
  await page.goto(`/pacientes/${ID}`)
  await page.getByRole('button', { name: m.inactivate, exact: true }).click()
  await expect(page.getByRole('button', { name: m.activate, exact: true })).toBeVisible()
  await page.getByRole('button', { name: m.activate, exact: true }).click()
  await expect(page.getByRole('button', { name: m.inactivate, exact: true })).toBeVisible()
  await page.getByRole('button', { name: m.archive, exact: true }).click()
  await page.getByRole('button', { name: m.archiveYes }).click()
  await expect(page).toHaveURL(/\/pacientes$/)
  await expect(page.getByText('Maria Ficha')).toHaveCount(0)
})
