// Mídia recebida (2.1r PR A) de ponta a ponta: o worker baixa do WAHA de mentira, guarda no bucket
// privado e a foto aparece na conversa; outra clínica não a alcança; endereço de fora não é seguido.
import { createCipheriv, randomBytes, randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { startWahaFake } from '../fixtures/waha-fake'
import { db } from './helpers/db'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const RUN = randomUUID().slice(0, 8)
const clinic = (name: string): TempMember => ({
  userId: randomUUID(),
  orgId: randomUUID(),
  slug: `e2e-midia-${name}-${RUN}`,
  orgName: `Midia ${name} ${RUN}`,
  email: `midia.${name}.${RUN}@teste24.local`,
  password: 'senha-dev-local-123',
  role: 'admin',
})
const A = clinic('a')
const B = clinic('b')
const SERVER_ID = randomUUID()
const CHANNEL_ID = randomUUID()
const SESSION = `e2e21_${RUN}`
const API_KEY = 'chave-ok-waha-midia-21'
const APP_KEY = Buffer.from('teste-e2e-chave-falsa-32-bytes!!')

function encrypt(plain: string, context: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', APP_KEY, iv)
  cipher.setAAD(Buffer.from(context, 'utf8'))
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', ...[iv, cipher.getAuthTag(), data].map((p) => p.toString('base64url'))].join('.')
}

let waha: Awaited<ReturnType<typeof startWahaFake>>

test.beforeAll(async () => {
  await createTempMember(A)
  await createTempMember(B)
  waha = await startWahaFake(API_KEY)
  waha.addSession(SESSION)
  await db(
    `insert into app.waha_servers (id, name, base_url, api_key_ciphertext, max_sessions, enabled)
     values ($1, $2, $3, $4, 5, false)`,
    [SERVER_ID, `Servidor Midia ${RUN}`, waha.url, encrypt(API_KEY, `waha:${SERVER_ID}`)],
  )
  await db(
    `insert into public.channels
       (id, organization_id, kind, name, status, external_id, webhook_token_hash, config)
     values ($1, $2, 'whatsapp_waha', 'Recepção', 'connected', $3, $4, $5)`,
    [CHANNEL_ID, A.orgId, SESSION, randomBytes(32).toString('hex'), { server_id: SERVER_ID }],
  )
})

test.afterAll(async () => {
  for (const table of ['messages', 'conversations', 'channels']) {
    await db(`delete from public.${table} where organization_id = $1`, [A.orgId])
  }
  await db('delete from app.waha_servers where id = $1', [SERVER_ID])
  await removeTempMember(A)
  await removeTempMember(B)
  await waha?.close()
})

async function receiveImage(phone: string, url: string) {
  const [row] = await db<{ conversation_id: string; message_id: string }>(
    `select * from public.ingest_inbound_message(
       $1, 'phone', $2, 'Paciente', $3, null, 'image', null, now(), false, $4, 'image/png', 'foto.png')`,
    [CHANNEL_ID, phone, randomUUID(), url],
  )
  return row!
}

async function login(page: Page, who: TempMember) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(who.email)
  await page.locator('input[type="password"]').fill(who.password)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(who.orgName, {
    timeout: 60_000,
  })
}

let messageId = ''

test('a foto recebida é guardada e aparece na conversa', async ({ page }) => {
  test.setTimeout(180_000)
  const got = await receiveImage('+351910055201', `${waha.url}/api/files/${SESSION}/foto.png`)
  messageId = got.message_id
  await login(page, A)
  await page.goto(`/conversas/${got.conversation_id}`)
  const img = page.getByTestId('message').locator('img').first()
  await expect(img).toBeVisible({ timeout: 90_000 })
  await expect
    .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth), { timeout: 30_000 })
    .toBeGreaterThan(0)
  const [row] = await db<{ media_storage_path: string }>(
    'select media_storage_path from public.messages where id = $1',
    [messageId],
  )
  expect(row!.media_storage_path).toMatch(new RegExp(`^${A.orgId}/.+/${messageId}\\.png$`))
})

test('outra clínica não alcança a mídia', async ({ page }) => {
  test.setTimeout(120_000)
  await login(page, B)
  const res = await page.request.get(`/api/v1/messages/${messageId}/media`)
  expect(res.status()).toBe(404)
})

test('endereço de fora do canal não é seguido', async () => {
  test.setTimeout(120_000)
  const got = await receiveImage('+351910055202', 'http://127.0.0.1:9/api/files/outra/foto.png')
  await expect
    .poll(
      async () => {
        const [job] = await db<{ status: string }>(
          `select status from app.jobs where kind = 'media_persist' and payload->>'message_id' = $1`,
          [got.message_id],
        )
        return job?.status
      },
      { timeout: 60_000 },
    )
    .toMatch(/failed|dead/)
  const [row] = await db<{ media_storage_path: string | null }>(
    'select media_storage_path from public.messages where id = $1',
    [got.message_id],
  )
  expect(row!.media_storage_path).toBeNull()
})
