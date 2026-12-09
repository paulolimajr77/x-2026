// Histórico do pedido de dados ao paciente (tarefa 1.38) contra o Supabase LOCAL. Clínica própria.
// Só escrito: roda no CI. Textos pelo i18n (pt-PT, a clínica é de Lisboa).
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const PASSWORD = 'senha-dev-local-123'
const ORG = '1c380000-0000-4000-8000-00000000000a'
const PATIENT = '1c380000-0000-4000-8000-000000000001'
const ADMIN = {
  userId: '1c380000-0000-4000-8000-000000000010',
  orgId: ORG,
  slug: 'e2e-intake-hist',
  orgName: 'Clínica E2E Histórico',
  email: 'hist-admin.e2e@teste.local',
  password: PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Histórico',
}
const panel = ptPT.patients.intake
const history = panel.history
const open = ptPT.intake

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  // No celular o nome da clínica fica fora do topo: espera sair do /login.
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })
}

async function openPanel(page: Page) {
  await page.goto(`/pacientes/${PATIENT}`)
  await page.getByRole('button', { name: panel.requestData, exact: true }).click()
  return page.getByTestId('side-panel')
}

async function copyLink(page: Page, confirmReplace: boolean) {
  const side = await openPanel(page)
  await side.getByRole('radio', { name: new RegExp(`^${panel.copy}`) }).click()
  await side.getByRole('button', { name: panel.sendCopy, exact: true }).click()
  if (confirmReplace) {
    await page
      .getByTestId('intake-replace-confirm')
      .getByRole('button', { name: panel.replaceYes })
      .click()
  }
  await expect(side.getByTestId('intake-url')).toHaveValue(/\/c\/[A-Za-z0-9_-]{43}$/)
  return side
}

const clean = () => removeTempMember(ADMIN)

test.beforeAll(async () => {
  await clean()
  await createTempMember(ADMIN)
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164, email)
     values ($1, $2, 'Paciente Histórico', '+351912000138', 'hist.e2e@teste.local')`,
    [PATIENT, ORG],
  )
})
test.afterAll(clean)

test('sem pedido nenhum: "Nenhum pedido ainda" e sem resumo no cabeçalho', async ({ page }) => {
  await login(page)
  const side = await openPanel(page)
  await expect(side.getByTestId('intake-history')).toContainText(history.title)
  await expect(side.getByTestId('intake-history-empty')).toHaveText(history.empty)
  await page.goto(`/pacientes/${PATIENT}`)
  await expect(page.getByTestId('intake-history-summary')).toHaveCount(0)
})

test('copiar a ligação aparece no histórico como "criada por Copiar" e aberta', async ({
  page,
}) => {
  await login(page)
  const side = await copyLink(page, false)
  const rows = side.getByTestId('intake-history-row')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText(
    `${history.createdBy.replace('{channel}', history.channel.copy)}`,
  )
  await expect(rows.first()).toContainText('Aberto até')
  await expect(rows.first()).toContainText('Ana Histórico')

  // O resumo do cabeçalho conta o pedido.
  await page.goto(`/pacientes/${PATIENT}`)
  await expect(page.getByTestId('intake-history-summary')).toContainText(
    /Pedidos de dados: 1 · último aberto até \d{2}\/\d{2}/,
  )
})

test('pedir outra (com confirmação) marca a anterior como "Substituído por outro pedido"', async ({
  page,
}) => {
  await login(page)
  const side = await copyLink(page, true)
  const rows = side.getByTestId('intake-history-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('Aberto até')
  await expect(rows.nth(1)).toContainText(history.status.replaced)
})

test('o filtro "Dados pedidos sem resposta" mostra o paciente', async ({ page }) => {
  await login(page)
  await page.goto('/pacientes')
  await page
    .getByRole('search')
    .getByRole('link', { name: ptPT.patients.filters.intakePending })
    .click()
  await expect(page).toHaveURL(/filtro=intake_pending/)
  await expect(page.getByText('Paciente Histórico').first()).toBeVisible()
})

test('o paciente preenche pela página pública e o histórico mostra "Preenchido em"', async ({
  page,
  browser,
}) => {
  await login(page)
  const side = await openPanel(page)
  // O banco guarda só o hash: cria uma ligação nova e usa o endereço mostrado na tela.
  await side.getByRole('radio', { name: new RegExp(`^${panel.copy}`) }).click()
  await side.getByRole('button', { name: panel.sendCopy, exact: true }).click()
  await page
    .getByTestId('intake-replace-confirm')
    .getByRole('button', { name: panel.replaceYes })
    .click()
  await expect(side.getByTestId('intake-url')).toHaveValue(/\/c\/[A-Za-z0-9_-]{43}$/)
  const url = await side.getByTestId('intake-url').inputValue()

  const visitor = await browser.newContext()
  const guest = await visitor.newPage()
  await guest.goto(url)
  await guest.getByRole('checkbox', { name: open.accept }).click()
  await guest.getByRole('button', { name: open.continue }).click()
  const form = guest.getByTestId('intake-form')
  await form.getByLabel(ptPT.patients.form.fields.city).fill('Porto')
  await form.getByRole('button', { name: open.send }).click()
  await expect(guest.getByTestId('intake-done')).toBeVisible()
  await visitor.close()

  const again = await openPanel(page)
  const rows = again.getByTestId('intake-history-row')
  await expect(rows).toHaveCount(3)
  await expect(rows.first()).toContainText('Preenchido em')
  await expect(rows.nth(1)).toContainText(history.status.replaced)

  await page.goto(`/pacientes/${PATIENT}`)
  await expect(page.getByTestId('intake-history-summary')).toContainText(
    /Pedidos de dados: 3 · último preenchido em \d{2}\/\d{2}/,
  )
})

test('depois do preenchimento o paciente some do filtro', async ({ page }) => {
  await login(page)
  await page.goto('/pacientes?filtro=intake_pending')
  await expect(page.getByText('Paciente Histórico')).toHaveCount(0)
})

test('no celular (440 px) o histórico cabe sem rolagem lateral', async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 900 })
  await login(page)
  const side = await openPanel(page)
  await expect(side.getByTestId('intake-history-row').first()).toBeVisible()
  await side.getByTestId('intake-history').scrollIntoViewIfNeeded()
  const overflow = (selector: string) =>
    page.evaluate((s) => {
      const el = s ? document.querySelector(s) : document.documentElement
      return el ? el.scrollWidth - el.clientWidth : 0
    }, selector)
  expect(await overflow('')).toBeLessThanOrEqual(1)
  expect(await overflow('[data-testid="intake-history"]')).toBeLessThanOrEqual(1)
  expect(await overflow('[data-testid="side-panel"]')).toBeLessThanOrEqual(1)

  await page.goto(`/pacientes/${PATIENT}`)
  await expect(page.getByTestId('intake-history-summary')).toBeVisible()
  expect(await overflow('')).toBeLessThanOrEqual(1)
})
