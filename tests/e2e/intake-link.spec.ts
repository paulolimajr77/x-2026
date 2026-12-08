// Cadastro pelo paciente por link e pacientes indicados (tarefa 1.12) contra o Supabase LOCAL.
// Clínica própria, para não mexer nos pacientes que outros testes usam em paralelo.
import { expect, test, type Browser, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { waitForOutbox } from './helpers/outbox'
import { createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const PASSWORD = 'senha-dev-local-123'
const ORG = '1c120000-0000-4000-8000-00000000000a'
const MARIA = '1c120000-0000-4000-8000-000000000001'
const REFERRED = '1c120000-0000-4000-8000-000000000002'
const ADMIN = {
  userId: '1c120000-0000-4000-8000-000000000010',
  orgId: ORG,
  slug: 'e2e-link',
  orgName: 'Clínica E2E Link',
  email: 'link-admin.e2e@teste.local',
  password: PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Link',
}
const PHONE = '+351912000122'
const EMAIL = 'maria.link.e2e@teste.local'
const panel = ptPT.patients.intake
const open = ptPT.intake
const fields = ptPT.patients.form.fields

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 30_000 })
}

/** Navegador sem sessão nenhuma: é como o paciente abre o link. */
async function visitor(browser: Browser) {
  const context = await browser.newContext()
  return { context, page: await context.newPage() }
}

// Os envios do teste não contam para o limite da próxima rodada.
const clean = async () => {
  await db('delete from app.intake_submit_attempts')
  await removeTempMember(ADMIN)
}

test.beforeAll(async () => {
  await clean()
  await createTempMember(ADMIN)
  // Faturação de empresa já preenchida: o envio pelo link não pode trocar o tipo sozinho.
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164, email, billing_kind)
     values ($1, $2, 'Maria Link', $3, $4, 'company')`,
    [MARIA, ORG, PHONE, EMAIL],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, referred_by_patient_id)
     values ($1, $2, 'Joana Indicada', $3)`,
    [REFERRED, ORG, MARIA],
  )
})
test.afterAll(clean)

let url = ''

test('a clínica copia o link na ficha', async ({ page }) => {
  await login(page)
  await page.goto(`/pacientes/${MARIA}`)
  await page.getByRole('button', { name: panel.requestData, exact: true }).click()
  const side = page.getByTestId('side-panel')
  await expect(side.getByRole('textbox', { name: panel.message })).toHaveValue(panel.defaultMessage)
  // Abrir o painel não cria link.
  await expect(side.getByRole('radio', { name: new RegExp(panel.email) })).toBeEnabled()
  expect(
    await db('select 1 from public.patient_intake_links where organization_id = $1', [ORG]),
  ).toHaveLength(0)

  await side.getByRole('button', { name: panel.preview, exact: true }).click()
  await expect(side.getByTestId('intake-preview')).toContainText('Olá, Maria!')

  await side.getByRole('radio', { name: new RegExp(`^${panel.copy}`) }).click()
  await side.getByRole('button', { name: panel.sendCopy, exact: true }).click()
  await expect(side.getByTestId('intake-url')).toHaveValue(/\/c\/[A-Za-z0-9_-]{43}$/)
  url = await side.getByTestId('intake-url').inputValue()
})

test('o paciente completa o cadastro sem login e o link só serve uma vez', async ({ browser }) => {
  const { context, page } = await visitor(browser)
  const response = await page.goto(url)
  expect(response?.headers()['referrer-policy']).toBe('no-referrer')
  expect(response?.headers()['x-robots-tag']).toContain('noindex')
  expect(response?.headers()['cache-control']).toContain('no-store')

  // Antes (e depois) do consentimento, nada do paciente na página.
  await expect(page.getByTestId('intake-consent')).toBeVisible({ timeout: 30_000 })
  for (const secret of ['Maria', PHONE, PHONE.slice(4), EMAIL]) {
    expect(await page.content()).not.toContain(secret)
  }
  await expect(page.getByTestId('intake-form')).toHaveCount(0)
  await expect(page.getByRole('button', { name: open.continue })).toBeDisabled()

  await page.getByRole('checkbox', { name: open.accept }).click()
  await page.getByRole('button', { name: open.continue }).click()
  const form = page.getByTestId('intake-form')
  await expect(form).toBeVisible()
  expect(await page.content()).not.toContain(EMAIL)

  // NIF errado volta com o aviso no campo, sem gastar o link.
  await form.getByLabel(fields.taxIdNif).fill('111')
  await form.getByRole('button', { name: open.send }).click()
  await expect(form.getByText(ptPT.patients.errors.invalidTaxId)).toBeVisible()

  await form.getByLabel(fields.taxIdNif).fill('123456789')
  await form.getByLabel(fields.birthDate).fill('1990-05-04')
  await form.getByLabel(fields.city).fill('Porto')
  await form.getByLabel(fields.billingEmail, { exact: true }).fill('faturas@teste.local')
  await form.getByRole('button', { name: open.send }).click()
  await expect(page.getByTestId('intake-done')).toBeVisible()

  await page.goto(url)
  await expect(page.getByTestId('intake-closed')).toContainText(open.closed.link_used)
  await context.close()

  const [row] = await db<Record<string, string>>(
    `select full_name, phone_e164, tax_id, city, birth_date::text as birth_date,
            billing_kind, billing_email
       from public.patients where id = $1`,
    [MARIA],
  )
  expect(row).toEqual({
    full_name: 'Maria Link',
    phone_e164: PHONE,
    tax_id: '123456789',
    city: 'Porto',
    birth_date: '1990-05-04',
    billing_kind: 'company',
    billing_email: 'faturas@teste.local',
  })
  const log = await db(
    `select 1 from app.audit_log
      where organization_id = $1 and entity = 'public.patients' and entity_id = $2
        and origin = 'api' and metadata ->> 'via' = 'intake_link' and actor_user_id is null`,
    [ORG, MARIA],
  )
  expect(log).toHaveLength(1)
})

test('a ficha mostra o que o paciente enviou', async ({ page }) => {
  await login(page)
  await page.goto(`/pacientes/${MARIA}`)
  await expect(page.getByTestId('tax-id')).toHaveText('***456***')
  await expect(page.getByText('04/05/1990')).toBeVisible()
})

test('endereço que não existe diz que o link não é válido', async ({ browser }) => {
  const { context, page } = await visitor(browser)
  await page.goto(`/c/${'x'.repeat(43)}`)
  await expect(page.getByTestId('intake-closed')).toContainText(
    // Sem clínica não há idioma dela: vale o padrão.
    'Este link não é válido',
    { timeout: 30_000 },
  )
  await context.close()
})

test('por e-mail, o convite vai para o endereço da ficha', async ({ page }) => {
  await login(page)
  await page.goto(`/pacientes/${MARIA}`)
  await page.getByRole('button', { name: panel.requestData, exact: true }).click()
  const side = page.getByTestId('side-panel')
  await side.getByRole('radio', { name: new RegExp(panel.email) }).click()
  await side.getByRole('button', { name: panel.sendEmail, exact: true }).click()
  await expect(side.getByText(panel.emailSent)).toBeVisible()
  const [message] = await waitForOutbox(EMAIL, 1)
  const sent = /https?:\/\/[^\s]*\/c\/[A-Za-z0-9_-]{43}/.exec(message.text)
  expect(sent).not.toBeNull()
  expect(sent?.[0]).not.toBe(url)
})

test('criar outro link com um ainda válido pede confirmação', async ({ page }) => {
  await login(page)
  await page.goto(`/pacientes/${MARIA}`)
  await page.getByRole('button', { name: panel.requestData, exact: true }).click()
  const side = page.getByTestId('side-panel')
  await side.getByRole('radio', { name: new RegExp(`^${panel.copy}`) }).click()
  const links = () =>
    db('select 1 from public.patient_intake_links where organization_id = $1', [ORG])
  const before = (await links()).length

  await side.getByRole('button', { name: panel.sendCopy, exact: true }).click()
  const confirm = page.getByTestId('intake-replace-confirm')
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: ptPT.shell.cancel }).click()
  await expect(confirm).toHaveCount(0)
  expect(await links()).toHaveLength(before)

  await side.getByRole('button', { name: panel.sendCopy, exact: true }).click()
  await confirm.getByRole('button', { name: panel.replaceYes }).click()
  await expect(side.getByTestId('intake-url')).toHaveValue(/\/c\/[A-Za-z0-9_-]{43}$/)
  expect(await links()).toHaveLength(before + 1)
})

test('pacientes indicados: na ficha de quem indicou e na lista', async ({ page }) => {
  await login(page)
  await page.goto(`/pacientes/${MARIA}`)
  await page.getByRole('button', { name: ptPT.patients.record.more }).click()
  await page.getByRole('menuitem', { name: panel.referrals }).click()
  const dialog = page.getByTestId('referrals-dialog')
  await expect(dialog.getByRole('link', { name: 'Joana Indicada' })).toBeVisible()

  await page.goto('/pacientes')
  await page
    .getByRole('button', { name: ptPT.patients.rowMenu.replace('{name}', 'Joana Indicada') })
    .click()
  await page.getByRole('menuitem', { name: panel.referrals }).click()
  await expect(dialog.getByText(panel.referralsEmpty)).toBeVisible()
})

test('ao cadastrar um paciente, "pedir dados agora" abre o painel', async ({ page }) => {
  await login(page)
  await page.goto('/pacientes')
  await page.getByRole('button', { name: ptPT.patients.new }).first().click()
  const form = page.getByTestId('patient-form')
  await form.getByLabel(fields.fullName).first().fill('Novo Cadastro')
  await form.getByLabel(fields.phone, { exact: true }).first().fill('913000123')
  await page.getByRole('button', { name: ptPT.patients.form.submit }).click()
  await page.getByTestId('patient-created').getByRole('button', { name: panel.requestNow }).click()
  const side = page.getByTestId('side-panel')
  await expect(side.getByTestId('request-data-panel')).toBeVisible()
  await expect(side.getByText('Novo Cadastro')).toBeVisible()
})
