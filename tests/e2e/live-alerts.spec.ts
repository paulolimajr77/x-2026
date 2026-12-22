// 2.4n: avisos ao vivo em qualquer tela (número do menu, aviso no canto, título da aba), no
// Supabase LOCAL. A tela sai de Conversas e o número continua mudando sem recarregar.
import { randomBytes, randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { db } from './helpers/db'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const RUN = randomUUID().slice(0, 8)
const clinic = (name: string): TempMember => ({
  userId: randomUUID(),
  orgId: randomUUID(),
  slug: `e2e-avisos-${name}-${RUN}`,
  orgName: `Avisos ${name} ${RUN}`,
  email: `avisos.${name}.${RUN}@teste24.local`,
  password: 'senha-dev-local-123',
  role: 'admin',
})
const A = clinic('a')
const B = clinic('b')
const CHANNEL_A = randomUUID()
const CHANNEL_B = randomUUID()

async function channel(id: string, orgId: string) {
  await db(
    `insert into public.channels
       (id, organization_id, kind, name, status, external_id, webhook_token_hash, config)
     values ($1, $2, 'whatsapp_waha', 'Recepção', 'connected', $3, $4, '{}')`,
    [id, orgId, `e2e_${id.slice(0, 8)}`, randomBytes(32).toString('hex')],
  )
}

test.beforeAll(async () => {
  await createTempMember(A)
  await createTempMember(B)
  await channel(CHANNEL_A, A.orgId)
  await channel(CHANNEL_B, B.orgId)
})

test.afterAll(async () => {
  for (const org of [A.orgId, B.orgId]) {
    for (const table of ['messages', 'conversations', 'channels']) {
      await db(`delete from public.${table} where organization_id = $1`, [org])
    }
  }
  await removeTempMember(A)
  await removeTempMember(B)
})

async function receive(channelId: string, phone: string, text: string, name: string) {
  await db(
    `select conversation_id from public.ingest_inbound_message(
       $1, 'phone', $2, $3, $4, $5, 'none', null, now(), false)`,
    [channelId, phone, name, randomUUID(), text],
  )
}

async function login(page: Page, who: TempMember) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(who.email)
  await page.locator('input[type="password"]').fill(who.password)
  await page.locator('button[type="submit"]').first().click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60_000 })
}

const badge = (page: Page) => page.getByTestId('nav-badge-conversations')

test('o arquivo do aviso do navegador responde sem login e como JavaScript', async ({
  request,
}) => {
  const res = await request.get('/notify-sw.js', { maxRedirects: 0 })
  expect(res.status()).toBe(200)
  expect(res.headers()['content-type']).toContain('javascript')
})

test('as rotas de aviso sem sessão respondem 401, não o login', async ({ request }) => {
  const res = await request.get('/api/v1/inbox/badge', { maxRedirects: 0 })
  expect(res.status()).toBe(401)
})

for (const size of [
  { name: 'computador', width: 1280, height: 800 },
  { name: '390 px', width: 390, height: 800 },
]) {
  test(`fora de Conversas o número muda, o aviso aparece e o título ganha (n) — ${size.name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: size.width, height: size.height })
    await login(page, A)
    await page.goto('/agenda')
    // A casca ligou o Realtime: espera o selo vazio e a assinatura.
    await expect(badge(page)).toHaveCount(0)
    await page.waitForTimeout(2500)
    const phone = `+3519${Math.floor(10_000_000 + Math.random() * 89_999_999)}`
    await receive(CHANNEL_A, phone, 'Boa tarde, queria marcar uma consulta', 'Carla Teste')
    if (size.width >= 768) {
      await expect(badge(page)).toHaveText('1', { timeout: 30_000 })
      await expect(page).toHaveTitle(/^\(1\) /)
    }
    // O aviso no canto, com nome e texto, em qualquer largura.
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Carla Teste' })
    await expect(toast).toBeVisible({ timeout: 30_000 })
    await expect(toast).toContainText('Boa tarde, queria marcar')
    const box = await toast.boundingBox()
    expect(box!.x).toBeLessThan(size.width / 2)
    expect(box!.y).toBeGreaterThan(size.height / 2)
  })
}

test('outra clínica não faz o selo nem o aviso da A mexer', async ({ page }) => {
  await login(page, B)
  await page.goto('/agenda')
  await page.waitForTimeout(2500)
  const before = await badge(page).count()
  await receive(CHANNEL_A, '+351910099001', 'Mensagem só da clínica A', 'Pessoa da A')
  await page.waitForTimeout(4000)
  expect(await badge(page).count()).toBe(before)
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Pessoa da A' })).toHaveCount(
    0,
  )
  await receive(CHANNEL_B, '+351910099002', 'Mensagem da clínica B', 'Pessoa da B')
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Pessoa da B' })).toBeVisible({
    timeout: 30_000,
  })
})
