// Fila e worker de ponta a ponta (2.8), no Supabase LOCAL, com o worker do webServer e um WAHA de
// mentira em 127.0.0.1. Sem navegador. Clínica nova a cada execução (o registro não se apaga).
import { createCipheriv, randomBytes, randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { startWahaFake } from '../fixtures/waha-fake'
import { db } from './helpers/db'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const RUN = randomUUID()
const MEMBER: TempMember = {
  userId: randomUUID(),
  orgId: randomUUID(),
  slug: `e2e-worker-${RUN.slice(0, 8)}`,
  orgName: 'Fila Worker',
  email: `worker.${RUN.slice(0, 8)}@teste28.local`,
  password: 'senha-dev-local-123',
  role: 'admin',
}
const SERVER_ID = randomUUID()
const CHANNEL_ID = randomUUID()
const SESSION = `e2e28_${RUN.slice(0, 8)}`
const PHONE = '+351910055001'
const API_KEY = 'chave-ok-waha-fila-28'
// A mesma chave FALSA do playwright.config (app e worker).
// A mesma chave FALSA do playwright.config.ts, escrita pelo texto (32 bytes).
const APP_KEY = Buffer.from('teste-e2e-chave-falsa-32-bytes!!').toString('base64')

/** Mesmo formato de lib/crypto/aes-gcm.ts, que não pode ser importado fora do Next (server-only). */
function encrypt(plain: string, context: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(APP_KEY, 'base64'), iv)
  cipher.setAAD(Buffer.from(context, 'utf8'))
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', ...[iv, cipher.getAuthTag(), data].map((p) => p.toString('base64url'))].join('.')
}

let waha: Awaited<ReturnType<typeof startWahaFake>>

test.beforeAll(async () => {
  await createTempMember(MEMBER)
  await db(
    `update public.business_hours set is_open = true, opens_at = '00:00', closes_at = '23:59'
      where organization_id = $1`,
    [MEMBER.orgId],
  )
  waha = await startWahaFake(API_KEY)
  waha.addSession(SESSION)
  // Desligado para novas ligações (outros testes não o recebem); o envio funciona igual.
  await db(
    `insert into app.waha_servers
       (id, name, base_url, api_key_ciphertext, max_sessions, enabled)
     values ($1, $2, $3, $4, 5, false)`,
    [
      SERVER_ID,
      `Servidor Fila ${RUN.slice(0, 8)}`,
      waha.url,
      encrypt(API_KEY, `waha:${SERVER_ID}`),
    ],
  )
  await db(
    `insert into public.channels
       (id, organization_id, kind, name, status, external_id, webhook_token_hash, config)
     values ($1, $2, 'whatsapp_waha', 'Canal Fila', 'connected', $3, $4, $5)`,
    [
      CHANNEL_ID,
      MEMBER.orgId,
      SESSION,
      randomBytes(32).toString('hex'),
      { server_id: SERVER_ID, protection: { delayReadMs: 0, delayMinMs: 0, delayMaxMs: 1200 } },
    ],
  )
})

test.afterAll(async () => {
  await db('delete from public.messages where organization_id = $1', [MEMBER.orgId])
  await db('delete from public.conversations where organization_id = $1', [MEMBER.orgId])
  await db('delete from public.channels where organization_id = $1', [MEMBER.orgId])
  await db('delete from app.waha_servers where id = $1', [SERVER_ID])
  await removeTempMember(MEMBER)
  await waha?.close()
})

async function receive(externalId: string): Promise<string> {
  const [row] = await db<{ conversation_id: string }>(
    `select conversation_id from public.ingest_inbound_message(
       $1, 'phone', $2, null, $3, 'Olá', 'none', null, now(), false)`,
    [CHANNEL_ID, PHONE, externalId],
  )
  return row!.conversation_id
}

const checks = () =>
  db<{ eligible: string; reason: string | null }>(
    `select metadata ->> 'eligible' as eligible, metadata ->> 'reason' as reason
       from app.audit_log
      where organization_id = $1 and action = 'agent_turn_checked' order by id`,
    [MEMBER.orgId],
  )

test('mensagem recebida: o worker confere o turno; com o módulo desligado e depois ligado', async () => {
  test.setTimeout(180_000)
  await receive(`${RUN}-1`)
  await expect
    .poll(checks, { timeout: 60_000 })
    .toEqual([{ eligible: 'false', reason: 'module_off' }])

  await db(
    `insert into public.org_modules (organization_id, module_key, enabled)
     values ($1, 'ai_agent', true)`,
    [MEMBER.orgId],
  )
  await receive(`${RUN}-2`)
  await expect.poll(async () => (await checks()).length, { timeout: 60_000 }).toBe(2)
  expect((await checks())[1]).toMatchObject({ eligible: 'true' })
})

test('resposta da equipe sai em duas bolhas e a mensagem vira "sent"', async () => {
  test.setTimeout(120_000)
  const conversation = await receive(`${RUN}-3`)
  const [queued] = await db<{ id: string }>(
    `select app.queue_outbound_message($1, $2, $3, 'user', $4, null, $5) as id`,
    [
      MEMBER.orgId,
      conversation,
      'Primeiro parágrafo.\n\nSegundo parágrafo.',
      MEMBER.userId,
      `e2e28-${RUN}`,
    ],
  )
  await expect
    .poll(
      async () =>
        (
          await db<{ status: string }>('select status from public.messages where id = $1', [
            queued!.id,
          ])
        )[0]!.status,
      { timeout: 60_000 },
    )
    .toBe('sent')
  expect(waha.sentTexts()).toEqual(
    ['Primeiro parágrafo.', 'Segundo parágrafo.'].map((text) => ({
      session: SESSION,
      chatId: `${PHONE.slice(1)}@c.us`,
      text,
    })),
  )
})
