// O turno do agente (2.11a) de ponta a ponta no Supabase LOCAL: worker do webServer com
// AGENT_TURN_ENABLED, IA de mentira (AI_TRANSPORT=fake) e um WAHA de mentira. Sem navegador.
// Clínica nova a cada execução; o registro de mensagens não se apaga.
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
  slug: `e2e-turno-${RUN.slice(0, 8)}`,
  orgName: 'Turno Agente',
  email: `turno.${RUN.slice(0, 8)}@teste211.local`,
  password: 'senha-dev-local-123',
  role: 'admin',
}
const SERVER_ID = randomUUID()
const CHANNEL_ID = randomUUID()
const CREDENTIAL_ID = randomUUID()
const AGENT_ID = randomUUID()
const VERSION_ID = randomUUID()
const SESSION = `e2e211_${RUN.slice(0, 8)}`
const API_KEY = 'chave-ok-waha-turno-211'
const STREET = 'Rua das Flores'
const APP_KEY = Buffer.from('teste-e2e-chave-falsa-32-bytes!!')

/** Mesmo formato de lib/crypto/aes-gcm.ts, que não pode ser importado fora do Next (server-only). */
function encrypt(plain: string, context: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', APP_KEY, iv)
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
  await db('update public.organizations set ai_monthly_allowance_cents = 1000 where id = $1', [
    MEMBER.orgId,
  ])
  await db(
    `update public.clinic_profiles set street = $2, street_number = '10' where organization_id = $1`,
    [MEMBER.orgId, STREET],
  )
  await db(
    `insert into public.org_modules (organization_id, module_key, enabled)
     values ($1, 'ai_agent', true)`,
    [MEMBER.orgId],
  )
  await db(`update public.organizations set locale = 'pt-PT' where id = $1`, [MEMBER.orgId])
  // IA incluída (openai/modelo-a) com preço: cada resposta do modelo falso custa centavos.
  await db(
    `insert into app.org_platform_ai_credentials
       (id, organization_id, provider, label, api_key_ciphertext, key_last4, models_available,
        validated_at)
     values ($1, $2, 'openai', 'Incluída', $3, 'plat', array['modelo-a'], now())`,
    [
      CREDENTIAL_ID,
      MEMBER.orgId,
      encrypt('chave-ok-incluida', `ai:included:${MEMBER.orgId}:${CREDENTIAL_ID}`),
    ],
  )
  await db(
    `insert into app.org_platform_ai_choices (organization_id, credential_id, model)
     values ($1, $2, 'modelo-a')`,
    [MEMBER.orgId, CREDENTIAL_ID],
  )
  await db(
    `insert into app.ai_model_prices (provider, model, input_micros_per_mtok, output_micros_per_mtok)
     values ('openai', 'modelo-a', 2500000, 5000000) on conflict do nothing`,
  )
  // Agente publicado, só com horário comercial e as 3 ferramentas desta fatia.
  await db(
    `insert into public.ai_agents (id, organization_id, name, purpose)
     values ($1, $2, 'Recepção E2E', 'reception')`,
    [AGENT_ID, MEMBER.orgId],
  )
  await db(
    `insert into public.ai_agent_versions
       (id, organization_id, agent_id, version_number, display_name, system_prompt, tool_ids,
        trigger_config, inbound_debounce_ms)
     values ($1, $2, $3, 1, 'Recepção', 'Você atende a recepção da clínica.',
             array['clinic_info','send_message','handoff_to_human'],
             '{"business_hours_only": true, "after_hours": "notice"}', 500)`,
    [VERSION_ID, MEMBER.orgId, AGENT_ID],
  )
  await db(
    `update public.ai_agent_versions set status = 'published', published_at = now() where id = $1`,
    [VERSION_ID],
  )
  await db('update public.ai_agents set published_version_id = $2 where id = $1', [
    AGENT_ID,
    VERSION_ID,
  ])

  waha = await startWahaFake(API_KEY)
  waha.addSession(SESSION)
  await db(
    `insert into app.waha_servers
       (id, name, base_url, api_key_ciphertext, max_sessions, enabled)
     values ($1, $2, $3, $4, 5, false)`,
    [
      SERVER_ID,
      `Servidor Turno ${RUN.slice(0, 8)}`,
      waha.url,
      encrypt(API_KEY, `waha:${SERVER_ID}`),
    ],
  )
  await db(
    `insert into public.channels
       (id, organization_id, kind, name, status, external_id, webhook_token_hash, config)
     values ($1, $2, 'whatsapp_waha', 'Canal Turno', 'connected', $3, $4, $5)`,
    [
      CHANNEL_ID,
      MEMBER.orgId,
      SESSION,
      randomBytes(32).toString('hex'),
      {
        server_id: SERVER_ID,
        protection: { delayReadMs: 0, delayMinMs: 0, delayMaxMs: 800, replyFrom: 0, replyTo: 24 },
      },
    ],
  )
})

test.afterAll(async () => {
  await db('delete from public.messages where organization_id = $1', [MEMBER.orgId])
  await db('delete from public.conversations where organization_id = $1', [MEMBER.orgId])
  await db('delete from public.channels where organization_id = $1', [MEMBER.orgId])
  await db('delete from app.waha_servers where id = $1', [SERVER_ID])
  await db('update public.ai_agents set published_version_id = null where id = $1', [AGENT_ID])
  await db('delete from public.ai_agent_versions where agent_id = $1', [AGENT_ID])
  await db('delete from public.ai_agents where id = $1', [AGENT_ID])
  await removeTempMember(MEMBER)
  await waha?.close()
})

async function receive(phone: string, externalId: string, text: string): Promise<string> {
  const [row] = await db<{ conversation_id: string }>(
    `select conversation_id from public.ingest_inbound_message(
       $1, 'phone', $2, null, $3, $4, 'none', null, now(), false)`,
    [CHANNEL_ID, phone, externalId, text],
  )
  return row!.conversation_id
}

const agentMessages = (conversation: string) =>
  db<{ message_text: string; status: string; idempotency_key: string | null }>(
    `select message_text, status, idempotency_key from public.messages
      where organization_id = $1 and conversation_id = $2 and author_kind = 'agent' order by created_at`,
    [MEMBER.orgId, conversation],
  )

test('"Qual o endereço?": a IA consulta a clínica, responde pelo WhatsApp e deixa o traço', async () => {
  test.setTimeout(120_000)
  const conversation = await receive('+351910055101', `${RUN}-a`, 'Qual o endereço?')
  await expect
    .poll(async () => (await agentMessages(conversation))[0]?.status, { timeout: 90_000 })
    .toBe('sent')
  const [reply] = await agentMessages(conversation)
  expect(reply!.message_text).toContain(STREET)
  expect(waha.sentTexts().some((s) => s.text.includes(STREET))).toBe(true)
  const [trace] = await db<{ status: string; steps: number }>(
    `select status, steps from app.agent_turn_traces where conversation_id = $1`,
    [conversation],
  )
  expect(trace).toMatchObject({ status: 'replied' })
})

test('duas bolhas seguidas do paciente viram um turno só', async () => {
  test.setTimeout(120_000)
  const phone = '+351910055102'
  const conversation = await receive(phone, `${RUN}-c1`, 'Olá')
  await receive(phone, `${RUN}-c2`, 'Qual o endereço?')
  await expect
    .poll(async () => (await agentMessages(conversation)).length, { timeout: 90_000 })
    .toBe(1)
  // Dá tempo de um segundo turno aparecer, se houvesse.
  await new Promise((resolve) => setTimeout(resolve, 5_000))
  expect(await agentMessages(conversation)).toHaveLength(1)
  const traces = await db(`select 1 from app.agent_turn_traces where conversation_id = $1`, [
    conversation,
  ])
  expect(traces).toHaveLength(1)
})

const conversationState = async (conversation: string) =>
  (
    await db<{ handoff_at: string | null; handoff_reason: string | null }>(
      `select handoff_at, handoff_reason from public.conversations where id = $1`,
      [conversation],
    )
  )[0]!

const traceOf = (conversation: string) =>
  db<{ status: string; outcome_code: string | null; steps: number; cost_micros: string | null }>(
    `select status, outcome_code, steps, cost_micros from app.agent_turn_traces
      where conversation_id = $1`,
    [conversation],
  )

test('"Quero falar com uma pessoa": um aviso, passa sem chamar o modelo e a IA fica quieta', async () => {
  test.setTimeout(120_000)
  const phone = '+351910055104'
  const conversation = await receive(phone, `${RUN}-h1`, 'Quero falar com uma pessoa')
  await expect
    .poll(async () => (await conversationState(conversation)).handoff_at, { timeout: 90_000 })
    .not.toBeNull()
  expect((await conversationState(conversation)).handoff_reason).toBe('patient_request')
  const [trace] = await traceOf(conversation)
  expect(trace).toMatchObject({ status: 'handoff', steps: 0, cost_micros: null })
  // A conversa passada não responde de novo.
  await receive(phone, `${RUN}-h2`, 'Quero falar com uma pessoa')
  await new Promise((resolve) => setTimeout(resolve, 8_000))
  const sent = await agentMessages(conversation)
  expect(sent).toHaveLength(1)
  expect(sent[0]!.message_text).toContain('uma pessoa da equipa')
})

test('promessa de pessoa sem a ferramenta: o fim do turno passa a conversa', async () => {
  test.setTimeout(120_000)
  const conversation = await receive('+351910055105', `${RUN}-p1`, 'confirmem lá a hora, por favor')
  await expect
    .poll(async () => (await conversationState(conversation)).handoff_at, { timeout: 90_000 })
    .not.toBeNull()
  expect((await conversationState(conversation)).handoff_reason).toBe('promised_handoff')
})

test('resposta comum com envio final: uma chamada só ao modelo', async () => {
  test.setTimeout(120_000)
  const conversation = await receive('+351910055106', `${RUN}-f1`, 'Bom dia')
  await expect
    .poll(async () => (await traceOf(conversation))[0]?.status, { timeout: 90_000 })
    .toBe('replied')
  expect((await traceOf(conversation))[0]!.steps).toBe(1)
})

test('fora do horário: aviso uma vez, nenhuma resposta e o turno fica adiado', async () => {
  test.setTimeout(120_000)
  // Só hoje fecha: a abertura seguinte existe e o aviso diz quando o turno volta.
  await db(
    `update public.business_hours set is_open = false
      where organization_id = $1 and weekday = (
        select extract(isodow from now() at time zone o.timezone)::int
          from public.organizations o where o.id = $1)`,
    [MEMBER.orgId],
  )
  const phone = '+351910055103'
  const conversation = await receive(phone, `${RUN}-b1`, 'Qual o endereço?')
  await expect
    .poll(async () => (await agentMessages(conversation)).length, { timeout: 90_000 })
    .toBe(1)
  const [notice] = await agentMessages(conversation)
  expect(notice!.idempotency_key).toMatch(/^afterhours:/)
  expect(notice!.message_text).not.toContain(STREET)
  // Outra mensagem no mesmo período não repete o aviso.
  await receive(phone, `${RUN}-b2`, 'Alguém aí?')
  await new Promise((resolve) => setTimeout(resolve, 8_000))
  expect(await agentMessages(conversation)).toHaveLength(1)
  const jobs = await db<{ status: string }>(
    `select status from app.jobs where organization_id = $1 and kind = 'agent_turn'
        and payload ->> 'conversationId' = $2 and status in ('queued','running')`,
    [MEMBER.orgId, conversation],
  )
  expect(jobs.length).toBeGreaterThan(0)
})
