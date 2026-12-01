// Administração da plataforma contra o Supabase LOCAL com o seed (ver login.spec.ts).
// Pré-requisitos: `pnpm db:start` + `pnpm db:reset`; o Mailpit local (porta 54324) guarda
// os e-mails de convite. O segundo fator (TOTP) é cadastrado pela própria tela /admin/mfa.
import { createHmac } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { Client } from 'pg'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }

// Os testes mexem nos fatores de MFA do mesmo usuário da plataforma: um de cada vez.
test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const DB_URL =
  process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:54324'
const PLATFORM_USER_ID = '0a000000-0000-4000-8000-000000000005'

async function db<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = new Client({ connectionString: DB_URL })
  await client.connect()
  try {
    return (await client.query(sql, params)).rows as T[]
  } finally {
    await client.end()
  }
}

// TOTP (RFC 6238): HMAC-SHA1, passo de 30 s, 6 dígitos. A chave vem em base32.
function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const ch of input.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0')
  }
  const bytes: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2))
  return Buffer.from(bytes)
}
function totp(secret: string, atMs = Date.now()): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / 1000 / 30)))
  const hmac = createHmac('sha1', base32Decode(secret)).update(counter).digest()
  const offset = hmac[hmac.length - 1] & 0xf
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000
  return code.toString().padStart(6, '0')
}

async function login(page: Page, email: string, password = DEV_PASSWORD) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(password)
  await page.getByRole('button', { name: ptBR.login.submit, exact: true }).click()
}

async function platformLoginWithMfa(page: Page) {
  // Começa sem segundo fator: o teste cadastra um novo e conhece a chave.
  await db('delete from auth.mfa_factors where user_id = $1', [PLATFORM_USER_ID])
  await login(page, 'plataforma@teste.local')
  // O administrador da plataforma não tem clínica: o login termina em /no-clinic.
  await expect(page).toHaveURL(/\/no-clinic$/)
  await page.goto('/admin')
  await expect(page).toHaveURL(/\/admin\/mfa$/)
  const secret = (await page.getByTestId('mfa-secret').textContent())?.trim() ?? ''
  expect(secret.length).toBeGreaterThan(10)
  await page.getByLabel(ptBR.admin.mfa.code).fill(totp(secret))
  await page.getByRole('button', { name: ptBR.admin.mfa.verify }).click()
  await expect(page).toHaveURL(/\/admin$/)
  return secret
}

test('usuário comum acessando /admin recebe 404', async ({ page }) => {
  await login(page, 'admin.br@teste.local')
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
  const res = await page.goto('/admin')
  expect(res?.status()).toBe(404)
  const mfa = await page.goto('/admin/mfa')
  expect(mfa?.status()).toBe(404)
  const clinics = await page.goto('/admin/clinics')
  expect(clinics?.status()).toBe(404)
})

test('sem sessão, /admin leva ao login', async ({ page }) => {
  await page.goto('/admin')
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin$/)
})

test('administrador sem MFA não passa de /admin/mfa; código errado não abre', async ({ page }) => {
  await db('delete from auth.mfa_factors where user_id = $1', [PLATFORM_USER_ID])
  await login(page, 'plataforma@teste.local')
  // O administrador da plataforma não tem clínica: o login termina em /no-clinic.
  await expect(page).toHaveURL(/\/no-clinic$/)
  await page.goto('/admin/clinics')
  await expect(page).toHaveURL(/\/admin\/mfa$/)
  await expect(page.getByTestId('mfa-secret')).toBeVisible()
  await page.getByLabel(ptBR.admin.mfa.code).fill('000000')
  await page.getByRole('button', { name: ptBR.admin.mfa.verify }).click()
  await expect(page.getByTestId('mfa-error')).toBeVisible()
  await page.goto('/admin/clinics')
  await expect(page).toHaveURL(/\/admin\/mfa$/)
})

test('administrador com MFA cria a clínica, liga módulo e o convidado entra', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000)
  await platformLoginWithMfa(page)

  const stamp = Date.now()
  const slug = `go4-teste-${stamp}`
  const adminEmail = `go4-${stamp}@teste.local`

  await page.goto('/admin/clinics')
  await page.getByRole('button', { name: ptBR.admin.list.newClinic }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(ptBR.admin.form.name).fill('GO4 Teste')
  await dialog.getByLabel(ptBR.admin.form.slug).fill(slug)
  await dialog.getByLabel(ptBR.admin.form.country).selectOption('PT')
  await dialog.getByLabel(ptBR.admin.form.adminEmail).fill(adminEmail)
  await dialog.getByRole('button', { name: ptBR.admin.form.create }).click()

  // Cai na tela da clínica, sem erro.
  await expect(page).toHaveURL(/\/admin\/clinics\/[0-9a-f-]{36}$/)
  await expect(page.getByTestId('admin-error')).toHaveCount(0)
  const detailUrl = page.url()

  // Na lista: país Portugal e moeda €.
  await page.goto('/admin/clinics')
  const row = page.getByTestId(`clinic-row-${slug}`)
  await expect(row).toContainText(ptBR.admin.countries.PT)
  await expect(row).toContainText('€')

  // Liga "Agente de atendimento" com franquia e confere depois de recarregar.
  await page.goto(detailUrl)
  const mod = page.getByTestId('module-ai_agent')
  await mod.getByRole('checkbox').check()
  await mod.getByRole('textbox').fill('20')
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST'),
    mod.getByRole('button', { name: ptBR.admin.detail.save }).click(),
  ])
  await page.reload()
  await expect(page.getByTestId('module-ai_agent').getByRole('checkbox')).toBeChecked()
  await expect(page.getByTestId('module-ai_agent').getByRole('textbox')).toHaveValue('20.00')

  // Registro de atividades: origem support na criação da clínica.
  const audit = await db<{ origin: string }>(
    `select l.origin from app.audit_log l join public.organizations o on o.id = l.organization_id
      where o.slug = $1 and l.entity = 'public.organizations' and l.action = 'insert'`,
    [slug],
  )
  expect(audit.map((a) => a.origin)).toEqual(['support'])

  // O convite chegou por e-mail: abre o link, escolhe a senha e entra na clínica.
  let link: string | null = null
  for (let i = 0; i < 20 && !link; i++) {
    const list = await (
      await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${adminEmail}`)}`)
    ).json()
    const id = list.messages?.[0]?.ID
    if (id) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()
      const match = /href="([^"]*\/auth\/confirm[^"]*)"/.exec(msg.HTML ?? '')
      link = match ? match[1].replaceAll('&amp;', '&') : null
    }
    if (!link) await new Promise((r) => setTimeout(r, 500))
  }
  expect(link, 'e-mail de convite').toBeTruthy()
  const invited = new URL(link as string)
  const guestContext = await browser.newContext()
  const guest = await guestContext.newPage()
  await guest.goto(`${baseURL}${invited.pathname}${invited.search}`)
  await expect(guest).toHaveURL(/\/auth\/set-password$/)
  await guest.locator('input[name="password"]').fill(`Senha${stamp}abc`)
  await guest.locator('button[type="submit"]').click()
  await expect(guest.getByTestId('active-clinic-name')).toHaveText('GO4 Teste')
  // O link é de uso único.
  await guest.context().clearCookies()
  await guest.goto(`${baseURL}${invited.pathname}${invited.search}`)
  await expect(guest).toHaveURL(/\/login\?error=invite/)
  await guestContext.close()
})
