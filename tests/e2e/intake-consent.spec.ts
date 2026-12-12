// Prova do consentimento do formulário público (tarefa 1.47, PR B) contra o Supabase LOCAL.
// Clínica própria (Lisboa, pt-PT). Escrito antes da tela: os data-testid do consentimento vêm do contrato.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

// A 1.ª página compilada do servidor de desenvolvimento passa de 30 s: o teste inteiro ganha folga.
test.describe.configure({ mode: 'serial', timeout: 90_000 })

const PASSWORD = 'senha-dev-local-123'
const ORG = '1c470000-0000-4000-8000-00000000000a'
const PATIENT = '1c470000-0000-4000-8000-000000000001'
const ADMIN = {
  userId: '1c470000-0000-4000-8000-000000000010',
  orgId: ORG,
  slug: 'e2e-intake-consent',
  orgName: 'Clínica E2E Consentimento',
  email: 'consent-admin.e2e@teste.local',
  password: PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Consentimento',
}
const VIEWER = {
  userId: '1c470000-0000-4000-8000-000000000011',
  orgId: ORG,
  email: 'consent-viewer.e2e@teste.local',
  password: PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Vera Leitora',
  collaboratorType: 'health_professional' as const,
}
const panel = ptPT.patients.intake
const open = ptPT.intake
const REASON = 'Pedido do paciente por telefone'

type Consent = {
  id: string
  text_version: string
  text_shown: string
  page_path: string
  ip: string | null
  user_agent: string | null
  revoked_at: string | null
  revoke_reason: string | null
}
const consents = () =>
  db<Consent>(
    `select id, text_version, text_shown, page_path, ip, user_agent, revoked_at::text,
            revoke_reason
       from public.patient_consents where organization_id = $1 and patient_id = $2`,
    [ORG, PATIENT],
  )

async function login(page: Page, email = ADMIN.email) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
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

const clean = async () => {
  await db('delete from app.intake_submit_attempts')
  await db('delete from auth.users where id = $1', [VIEWER.userId])
  await removeTempMember(ADMIN)
}

test.beforeAll(async () => {
  await clean()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(VIEWER)
  // Só leitura: o perfil de exemplo perde a edição de pacientes.
  await db(
    `delete from public.role_permissions
      where organization_id = $1 and permission_key = 'patients.edit'
        and role_id = (select id from public.roles where organization_id = $1 and name = 'Profissional')`,
    [ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164, email)
     values ($1, $2, 'Paciente Consentimento', '+351912000147', 'consent.e2e@teste.local')`,
    [PATIENT, ORG],
  )
})
test.afterAll(clean)

test('o paciente concorda e envia: o banco guarda a prova do consentimento', async ({
  page,
  browser,
}) => {
  await login(page)
  const side = await openPanel(page)
  await side.getByRole('radio', { name: new RegExp(`^${panel.copy}`) }).click()
  await side.getByRole('button', { name: panel.sendCopy, exact: true }).click()
  await expect(side.getByTestId('intake-url')).toHaveValue(/\/c\/[A-Za-z0-9_-]{43}$/)
  const url = await side.getByTestId('intake-url').inputValue()
  const token = url.split('/c/')[1]

  const visitor = await browser.newContext()
  const guest = await visitor.newPage()
  await guest.goto(url)
  await expect(guest.getByTestId('intake-consent')).toBeVisible({ timeout: 30_000 })
  // Sem marcar "Li e concordo" não há envio, logo não há consentimento.
  await expect(guest.getByRole('button', { name: open.continue })).toBeDisabled()
  expect(await consents()).toHaveLength(0)

  await guest.getByRole('checkbox', { name: open.accept }).click()
  await guest.getByRole('button', { name: open.continue }).click()
  const form = guest.getByTestId('intake-form')
  await form.getByLabel(ptPT.patients.form.fields.city).fill('Porto')
  await form.getByRole('button', { name: open.send }).click()
  await expect(guest.getByTestId('intake-done')).toBeVisible()
  await visitor.close()

  const rows = await consents()
  expect(rows).toHaveLength(1)
  const [c] = rows
  const [link] = await db<{ id: string }>(
    'select id from public.patient_intake_links where organization_id = $1 and patient_id = $2',
    [ORG, PATIENT],
  )
  expect(c.text_version).toBe('provisorio-1')
  expect(c.text_shown).toContain(ADMIN.orgName)
  expect(c.page_path).toBe(`/c/${link.id}`)
  expect(c.page_path).not.toContain(token)
  // Sem proxy na frente (E2E local) não há IP confiável: o IP é nulo; na VPS vem de x-real-ip.
  expect(c.ip === null || c.ip.length > 0).toBe(true)
  expect(c.user_agent).toBeTruthy()
  expect(c.revoked_at).toBeNull()
})

test('a ficha mostra o consentimento e abre o texto, o IP e o navegador gravados', async ({
  page,
}) => {
  await login(page)
  const side = await openPanel(page)
  const row = side.getByTestId('intake-history-row').first()
  const line = row.getByTestId('intake-consent-line')
  await expect(line).toContainText(/Concordou com o termo em \d{2}\/\d{2}\/\d{2,4}/)
  await expect(line).toContainText('provisorio-1')

  const [c] = await consents()
  await row.getByTestId('intake-consent-view').click()
  const dialog = page.getByTestId('intake-consent-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('intake-consent-text')).toHaveText(c.text_shown)
  await expect(dialog.getByTestId('intake-consent-ip')).toContainText(c.ip ?? '')
  await expect(dialog.getByTestId('intake-consent-ua')).toContainText(c.user_agent ?? '')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('no celular (440 px) a linha e o botão de revogar cabem e se tocam', async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 900 })
  await login(page)
  const side = await openPanel(page)
  const row = side.getByTestId('intake-history-row').first()
  await expect(row.getByTestId('intake-consent-line')).toBeVisible()
  const revoke = row.getByTestId('intake-consent-revoke')
  await revoke.scrollIntoViewIfNeeded()
  await expect(revoke).toBeVisible()
  const box = await revoke.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(1)
})

test('revogar exige motivo de 5 letras, registra quem e quando, e some o botão', async ({
  page,
}) => {
  await login(page)
  const side = await openPanel(page)
  const row = side.getByTestId('intake-history-row').first()
  await row.getByTestId('intake-consent-revoke').click()
  const dialog = page.getByTestId('intake-consent-revoke-dialog')
  const confirm = dialog.getByTestId('intake-consent-revoke-confirm')
  const reason = dialog.getByTestId('intake-consent-revoke-reason')
  await expect(confirm).toBeDisabled()
  await reason.fill('abcd')
  await expect(confirm).toBeDisabled()
  await reason.fill(REASON)
  await expect(confirm).toBeEnabled()
  await confirm.click()

  const revoked = row.getByTestId('intake-consent-revoked')
  await expect(revoked).toContainText(/Revogado em/)
  await expect(revoked).toContainText(ADMIN.fullName)
  await expect(revoked).toContainText(REASON)
  await expect(row.getByTestId('intake-consent-revoke')).toHaveCount(0)

  const [c] = await consents()
  expect(c.revoked_at).not.toBeNull()
  expect(c.revoke_reason).toBe(REASON)
  const log = await db(
    `select 1 from app.audit_log
      where organization_id = $1 and entity = 'public.patient_consents' and entity_id = $2
        and action = 'update'`,
    [ORG, c.id],
  )
  expect(log.length).toBeGreaterThanOrEqual(1)
})

test('quem só tem patients.view não vê o pedido de dados nem o consentimento', async ({ page }) => {
  await login(page, VIEWER.email)
  await page.goto(`/pacientes/${PATIENT}`)
  await expect(
    page.getByTestId('active-clinic-name').or(page.locator('main')).first(),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: panel.requestData, exact: true })).toHaveCount(0)
  await expect(page.getByTestId('intake-consent-line')).toHaveCount(0)
  await expect(page.getByTestId('intake-consent-view')).toHaveCount(0)
})
