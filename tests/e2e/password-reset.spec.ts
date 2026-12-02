// Esqueci minha senha (1.5a): e-mail pela caixa de saída de teste (EMAIL_TRANSPORT=log).
import { expect, test } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import { db } from './helpers/db'
import { acceptLink, readOutbox, waitForOutbox } from './helpers/outbox'

test.describe.configure({ mode: 'serial' })

const KNOWN = 'admin.pt@teste.local'

test.beforeEach(async () => {
  // O limite de 3 pedidos por hora vale entre execuções: zera só para o teste.
  await db('delete from app.email_requests')
})

test('e-mail conhecido: 1 mensagem; abrir o link não troca a sessão; "Continuar" leva à senha', async ({
  page,
  browser,
}) => {
  const before = readOutbox(KNOWN).length
  await page.goto('/login')
  await page.getByTestId('forgot-link').click()
  await expect(page).toHaveURL(/\/login\/recuperar$/)
  await page.locator('input[type="email"]').fill(KNOWN)
  await page.getByRole('button', { name: ptBR.recover.submit, exact: true }).click()
  await expect(page.getByTestId('recover-sent')).toHaveText(ptBR.recover.sent)

  const sent = await waitForOutbox(KNOWN, before + 1)
  expect(sent).toHaveLength(before + 1)
  const link = acceptLink(sent[sent.length - 1])
  expect(link).toMatch(/\/auth\/accept\?token_hash=.+&type=recovery/)

  // Registro: pedido de redefinição, só com o hash do e-mail.
  const events = await db<{ metadata: Record<string, string> }>(
    `select metadata from app.audit_log where action = 'password_reset_requested' order by id desc limit 1`,
  )
  expect(events[0].metadata.email_sha256).toMatch(/^[0-9a-f]{64}$/)
  expect(JSON.stringify(events[0].metadata)).not.toContain(KNOWN)

  // Outra pessoa/robô abre o link: nada acontece, não há sessão.
  const ctx = await browser.newContext()
  const guest = await ctx.newPage()
  const opened = await guest.goto(link)
  expect(opened?.headers()['referrer-policy']).toBe('no-referrer')
  await expect(guest).toHaveURL(/\/auth\/accept\?/)
  const cookies = await ctx.cookies()
  expect(cookies.filter((c) => c.name.startsWith('sb-'))).toHaveLength(0)

  // Só o clique gasta o link.
  await guest.getByTestId('accept-continue').click()
  await expect(guest).toHaveURL(/\/auth\/set-password$/)
  await guest.locator('input[name="password"]').fill(`NovaSenha${Date.now()}x`)
  await guest.locator('button[type="submit"]').click()
  await expect(guest.getByTestId('active-clinic-name')).toBeVisible()

  const changed = await db<{ n: number }>(
    `select count(*)::int as n from app.audit_log where action = 'password_changed'`,
  )
  expect(changed[0].n).toBeGreaterThan(0)

  // Uso único.
  await ctx.clearCookies()
  await guest.goto(link)
  await guest.getByTestId('accept-continue').click()
  await expect(guest).toHaveURL(/\/login\?error=invite/)
  await ctx.close()

  // Devolve a senha do seed para os outros testes.
  await db(
    `update auth.users set encrypted_password = extensions.crypt('senha-dev-local-123', extensions.gen_salt('bf')) where email = $1`,
    [KNOWN],
  )
})

test('e-mail desconhecido: mesma mensagem e nada na caixa de saída', async ({ page }) => {
  const ghost = `fantasma-${Date.now()}@teste.local`
  await page.goto('/login/recuperar')
  await page.locator('input[type="email"]').fill(ghost)
  await page.getByRole('button', { name: ptBR.recover.submit, exact: true }).click()
  await expect(page.getByTestId('recover-sent')).toHaveText(ptBR.recover.sent)
  await page.waitForTimeout(1000)
  expect(readOutbox(ghost)).toHaveLength(0)
})

test('4º pedido na mesma hora: mesma resposta, sem nova mensagem', async ({ page }) => {
  const before = readOutbox(KNOWN).length
  for (let i = 0; i < 4; i++) {
    await page.goto('/login/recuperar')
    await page.locator('input[type="email"]').fill(KNOWN)
    await page.getByRole('button', { name: ptBR.recover.submit, exact: true }).click()
    await expect(page.getByTestId('recover-sent')).toBeVisible()
  }
  const sent = await waitForOutbox(KNOWN, before + 3)
  await page.waitForTimeout(1000)
  expect(readOutbox(KNOWN).length - before).toBe(3)
  expect(sent.length).toBeGreaterThanOrEqual(before + 3)
})

test('e-mail recusado continua no campo', async ({ page }) => {
  await page.goto('/login/recuperar')
  // O navegador aceita sem ponto no domínio; o servidor recusa.
  await page.locator('input[type="email"]').fill('maria@clinica')
  await page.getByRole('button', { name: ptBR.recover.submit, exact: true }).click()
  await expect(page.getByText(ptBR.admin.errors.invalidEmail)).toBeVisible()
  await expect(page.locator('input[type="email"]')).toHaveValue('maria@clinica')
})
