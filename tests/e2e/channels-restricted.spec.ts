// Número restrito pelo WhatsApp (2.2r): aviso no cartão, confirmação antes de reconectar e um
// reinício só. Supabase LOCAL e WAHA de mentira. Roda no projeto "worker": grava em app.waha_servers.
import { createCipheriv, randomBytes, randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { startWahaFake } from '../fixtures/waha-fake'
import { confirmModal } from './helpers/confirm'
import { db } from './helpers/db'
import { DEV_PASSWORD } from './helpers/platform-admin'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const APP_KEY = Buffer.from('dGVzdGUtZTJlLWNoYXZlLWZhbHNhLTMyLWJ5dGVzISE=', 'base64')
const API_KEY = 'chave-waha-falsa-restrito'
const SERVER_ID = randomUUID()
const CHANNEL_ID = randomUUID()
const SESSION = `e2e_restrito_${CHANNEL_ID.slice(0, 8)}`
const CLINIC: TempMember = {
  userId: 'e22f0000-0000-4000-8000-000000000001',
  orgId: 'e22f0000-0000-4000-8000-00000000000a',
  slug: 'e2e-canal-restrito',
  orgName: 'Canal Restrito',
  email: 'canal.restrito@teste22r.local',
  password: DEV_PASSWORD,
  role: 'admin',
}

/** Mesmo formato de lib/crypto/aes-gcm.ts, que não pode ser importado fora do Next. */
function encrypt(plain: string, context: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', APP_KEY, iv)
  cipher.setAAD(Buffer.from(context, 'utf8'))
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', ...[iv, cipher.getAuthTag(), data].map((p) => p.toString('base64url'))].join('.')
}

let waha: Awaited<ReturnType<typeof startWahaFake>>

test.beforeAll(async () => {
  await createTempMember(CLINIC)
  waha = await startWahaFake(API_KEY)
  waha.addSession(SESSION)
  await db(
    `insert into app.waha_servers
       (id, name, base_url, api_key_ciphertext, max_sessions, enabled)
     values ($1, $2, $3, $4, 5, false)`,
    [SERVER_ID, `Servidor Restrito ${SESSION}`, waha.url, encrypt(API_KEY, `waha:${SERVER_ID}`)],
  )
  await db(
    `insert into public.channels
       (id, organization_id, kind, name, status, external_id, webhook_token_hash, config,
        restricted_at, restricted_code)
     values ($1, $2, 'whatsapp_waha', 'Restrito E2E', 'connected', $3, $4, $5, now(), '463')`,
    [CHANNEL_ID, CLINIC.orgId, SESSION, randomBytes(32).toString('hex'), { server_id: SERVER_ID }],
  )
})

test.afterAll(async () => {
  await db('delete from public.channels where organization_id = $1', [CLINIC.orgId])
  await db('delete from app.waha_servers where id = $1', [SERVER_ID])
  await removeTempMember(CLINIC)
  await waha?.close()
})

async function openChannels(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(CLINIC.email)
  await page.locator('input[type="password"]').fill(CLINIC.password)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(CLINIC.orgName, {
    timeout: 60_000,
  })
  await page.goto('/ia/canais')
}

const restartedAt = async () =>
  (
    await db<{ restarted_at: string | null }>(
      'select restarted_at from public.channels where id = $1',
      [CHANNEL_ID],
    )
  )[0]!.restarted_at

test('aviso no cartão, confirmação antes de reconectar e um reinício com duplo clique', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await openChannels(page)
  const row = page.getByTestId('channel-row').filter({ hasText: 'Restrito E2E' })
  await expect(row).toHaveAttribute('data-status', 'connected', { timeout: 60_000 })
  await expect(row.getByTestId('channel-health-r463')).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(row.getByTestId('channel-health-r463')).toBeVisible()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0)

  await row.getByTestId('channel-menu').click()
  await page.getByRole('menuitem', { name: /Reconectar|Voltar a ligar/ }).click()
  await expect(confirmModal(page)).toContainText(/restri/i)
  // Nada foi feito só por abrir a janela.
  expect(await restartedAt()).toBeNull()

  await confirmModal(page).getByTestId('confirm-dialog-yes').dblclick()
  await expect.poll(restartedAt).not.toBeNull()
  await expect.poll(() => waha.sessionActions()).toContain('start')
  // O vigia não religa sessão no QR: um logout e um start só.
  expect(waha.sessionActions()).toEqual(['logout', 'start'])
})
