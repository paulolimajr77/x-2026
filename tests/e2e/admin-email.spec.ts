// Tela /admin/email (1.5a) contra o Supabase LOCAL. O app roda com EMAIL_TRANSPORT=log: a
// mensagem de teste vai para a caixa de saída de arquivo (ver helpers/outbox.ts).
import { expect, test } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import { db } from './helpers/db'
import { readOutbox, waitForOutbox } from './helpers/outbox'
import { ensurePlatformAdmin, platformLoginWithMfa } from './helpers/platform-admin'

test.describe.configure({ mode: 'serial' })

const ID = '0e000000-0000-4000-8000-0000000000e1'
const EMAIL = 'plataforma.email@teste.local'
const KEY = 're_test_1234'

test('administrador grava a chave, vê só o final e envia o teste para si mesmo', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await ensurePlatformAdmin(ID, EMAIL)
  await db('delete from app.platform_email_settings')
  const before = readOutbox(EMAIL).length

  await platformLoginWithMfa(page, ID, EMAIL)
  await page.getByTestId('admin-nav-email').click()
  await expect(page).toHaveURL(/\/admin\/email$/)

  await page.getByTestId('email-api-key').fill(KEY)
  await page.getByLabel(ptBR.adminEmail.fromEmail).fill('suporte@exemplo.test')
  await page.getByLabel(ptBR.adminEmail.fromName).fill('Clinic AI')
  await page.getByRole('button', { name: ptBR.adminEmail.save, exact: true }).click()
  await expect(page.getByTestId('email-saved')).toBeVisible()
  await expect(page.getByTestId('email-key-last4')).toHaveText('••••1234')

  // O segredo nunca volta ao navegador: nem na página, nem no HTML de depois do reload.
  await page.reload()
  await expect(page.getByTestId('email-key-last4')).toHaveText('••••1234')
  expect(await page.content()).not.toContain(KEY)

  // No banco: texto cifrado (não a chave) e o final.
  const [row] = await db<{ api_key_ciphertext: string; api_key_last4: string }>(
    'select api_key_ciphertext, api_key_last4 from app.platform_email_settings',
  )
  expect(row.api_key_last4).toBe('1234')
  expect(row.api_key_ciphertext.startsWith('v1.')).toBe(true)
  expect(row.api_key_ciphertext).not.toContain(KEY)
  const leaked = await db<{ n: number }>(
    `select count(*)::int as n from app.audit_log where metadata::text like '%' || $1 || '%'`,
    [KEY],
  )
  expect(leaked[0].n).toBe(0)

  // Enviar teste: 1 mensagem, só para o e-mail do próprio administrador.
  await page.getByTestId('email-send-test').click()
  await expect(page.getByTestId('email-tested')).toBeVisible()
  const sent = await waitForOutbox(EMAIL, before + 1)
  expect(sent).toHaveLength(before + 1)
  expect(JSON.stringify(sent)).not.toContain(KEY)

  // Trocar só o remetente mantém a chave.
  await page.getByLabel(ptBR.adminEmail.fromName).fill('Outro Nome')
  await page.getByRole('button', { name: ptBR.adminEmail.save, exact: true }).click()
  await expect(page.getByTestId('email-saved')).toBeVisible()
  await expect(page.getByTestId('email-key-last4')).toHaveText('••••1234')
})

test('usuário comum recebe 404 em /admin/email', async ({ page }) => {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill('admin.br@teste.local')
  await page.locator('input[type="password"]').fill('senha-dev-local-123')
  await page.getByRole('button', { name: ptBR.login.submit, exact: true }).click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
  const res = await page.goto('/admin/email')
  expect(res?.status()).toBe(404)
})

test('configuração recusada mantém o que foi digitado', async ({ page }) => {
  test.setTimeout(120_000)
  await ensurePlatformAdmin(ID, EMAIL)
  await db('delete from app.platform_email_settings')
  await platformLoginWithMfa(page, ID, EMAIL)
  await page.goto('/admin/email')
  await page.getByTestId('email-api-key').fill('curta')
  await page.getByLabel(ptBR.adminEmail.fromEmail).fill('suporte@exemplo.test')
  await page.getByLabel(ptBR.adminEmail.fromName).fill('Nome Digitado')
  await page.getByRole('button', { name: ptBR.adminEmail.save, exact: true }).click()
  await expect(page.getByTestId('email-error')).toHaveText(ptBR.adminEmail.errors.invalidKey)
  await expect(page.getByLabel(ptBR.adminEmail.fromEmail)).toHaveValue('suporte@exemplo.test')
  await expect(page.getByLabel(ptBR.adminEmail.fromName)).toHaveValue('Nome Digitado')
})
