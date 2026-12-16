'use server'
// Ações de IA › Canais (WhatsApp por QR code, 2.2). A clínica é a ativa (getOrgForWrite); o canal
// é conferido com a sessão da pessoa ANTES de qualquer uso da chave de serviço ou do WAHA.
import { randomBytes } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { normalizePhone } from '@/lib/patients/phone'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import {
  abortWahaChannel,
  claimChannelRestart,
  loadChannelRuntime,
  loadWahaRuntime,
  runtimeProxy,
  saveChannelSecret,
  updateChannelHealth,
} from '@/lib/supabase/waha-admin'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { SESSION_STATES } from './adapters/waha'
import { CODIGO_NUMERO_RESTRITO, restricaoQuePedeConfirmacao } from './restricao-na-reconexao'
import { configComProxy, proxyConfereNaConfig, proxyParaConfigDoWaha } from './proxy/proxy-de-saida'
import type { ChannelStatus } from './types'
import { createWahaClient, WahaError } from './waha-client'

export type ChannelActionResult = {
  ok: boolean
  /** Chave de whatsappChannels.errors. */
  error?: string
  /** Desconectado aqui, mas o servidor WAHA não respondeu. */
  warning?: 'wahaUnreachable'
  channelId?: string
  status?: ChannelStatus
  phone?: string | null
  qr?: string
  code?: string
}

const CONNECT: PermissionKey[] = ['ai_channels.channels_connect', 'automations.whatsapp_connect']
const DISCONNECT: PermissionKey[] = [
  'ai_channels.channels_disconnect',
  'automations.whatsapp_disconnect',
]

const DB_ERRORS: Record<string, string> = {
  no_waha_capacity: 'noCapacity',
  invalid_name: 'invalidName',
  channel_limit_reached: 'channel_limit_reached',
  channel_not_found: 'channel_not_found',
}

// Dois cliques em "Religar" viram um reinício só.
const RECONNECT_EVERY_SECONDS = 30

const id = z.guid('generic')
const channelName = z.string('invalidName').trim().min(1, 'invalidName').max(80, 'invalidName')

const fail = (error: string): ChannelActionResult => ({ ok: false, error })
const done = (extra: Partial<ChannelActionResult> = {}): ChannelActionResult => {
  revalidatePath('/ia/canais')
  return { ok: true, ...extra }
}

function dbFail(error: { code?: string; message: string }, orgId: string): ChannelActionResult {
  if (error.code === '42501') return fail('forbidden')
  const key = DB_ERRORS[error.message]
  if (!key) logError(error.message, { route: 'channels', orgId })
  return fail(key ?? 'generic')
}

async function asClinic<T>(
  renderedOrgId: string,
  anyOf: PermissionKey[],
  input: z.ZodSafeParseResult<T>,
  work: (data: T, db: AppSupabaseClient, org: ActiveOrg) => Promise<ChannelActionResult>,
): Promise<ChannelActionResult> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
  const checks = await Promise.all(anyOf.map((key) => checkPermission(key)))
  if (!checks.some((c) => c.allowed)) return fail('forbidden')
  if (!input.success) return fail(input.error.issues[0].message)
  const db = await createAuditedServerClient()
  if (!db) return fail('forbidden')
  try {
    return await work(input.data, db, org)
  } catch (error) {
    // Só códigos curtos chegam aqui (WahaError, waha_db_error): sem chave nem corpo.
    logError(error instanceof Error ? error.message : 'unknown', {
      route: 'channels',
      orgId: org.id,
    })
    return fail(error instanceof WahaError ? 'wahaUnreachable' : 'generic')
  }
}

/** Canal ligado DESTA clínica (RLS + filtro); só então vale usar a chave de serviço. */
async function ownChannel(db: AppSupabaseClient, orgId: string, channelId: string) {
  const { data, error } = await db
    .from('channels')
    .select('id, status, phone_e164, restricted_at, restricted_code')
    .eq('id', channelId)
    .eq('organization_id', orgId)
    .eq('kind', 'whatsapp_waha')
    .neq('status', 'disabled')
    .maybeSingle()
  if (error) throw new Error('channel_read_failed')
  return data
}

async function wahaFor(channelId: string) {
  const server = await loadWahaRuntime(channelId)
  if (!server) throw new WahaError('waha_not_configured')
  return { client: createWahaClient(server), session: server.session }
}

/** Abre a sessão no WAHA para o canal que o banco acabou de pôr em "connecting". */
async function openSession(
  row: { channel_id: string; webhook_token: string } | undefined,
  orgId: string,
) {
  if (!row) return fail('generic')
  try {
    const { client, session } = await wahaFor(row.channel_id)
    const hmacKey = randomBytes(32).toString('hex')
    await saveChannelSecret(row.channel_id, orgId, hmacKey)
    const base = process.env.WAHA_WEBHOOK_BASE_URL || 'http://clinic-ai-app:3000'
    const runtime = await loadChannelRuntime(row.channel_id)
    const proxy = runtime && runtimeProxy(runtime)
    await client.startSession(
      session,
      `${base}/api/webhooks/waha/${row.webhook_token}`,
      hmacKey,
      proxy && proxyParaConfigDoWaha(proxy),
    )
  } catch (cause) {
    // Sem sessão no WAHA o canal não presta: apaga o que tiver sido criado e libera a vaga.
    await wahaFor(row.channel_id)
      .then(({ client, session }) => client.deleteSession(session))
      .catch(() => {})
    await abortWahaChannel(row.channel_id)
    revalidatePath('/ia/canais')
    throw cause
  }
  return done({ channelId: row.channel_id })
}

export async function connectWhatsApp(
  renderedOrgId: string,
  values: { name: string; riskAccepted: boolean },
) {
  const input = z
    .object({ name: channelName, riskAccepted: z.literal(true, 'generic') })
    .safeParse(values)
  return asClinic(renderedOrgId, CONNECT, input, async ({ name }, db, org) => {
    const { data, error } = await db.rpc('connect_whatsapp_waha', { p_org: org.id, p_name: name })
    return error ? dbFail(error, org.id) : openSession(data[0], org.id)
  })
}

export async function reenableChannel(
  renderedOrgId: string,
  channelId: string,
  values: { riskAccepted: boolean },
) {
  const input = z
    .object({ channelId: id, riskAccepted: z.literal(true, 'generic') })
    .safeParse({ channelId, ...values })
  return asClinic(renderedOrgId, CONNECT, input, async (data, db, org) => {
    const { data: rows, error } = await db.rpc('reenable_whatsapp_waha', {
      p_org: org.id,
      p_channel_id: data.channelId,
    })
    return error ? dbFail(error, org.id) : openSession(rows[0], org.id)
  })
}

const channelStatusOf = (wahaStatus: string): ChannelStatus =>
  SESSION_STATES[wahaStatus] ?? 'connecting'

/** Consulta o WAHA e grava o que mudou; quem reinicia sessão presa é o vigia do worker. */
export async function getConnectionState(renderedOrgId: string, channelId: string, withQr = false) {
  const input = id.safeParse(channelId)
  return asClinic(renderedOrgId, CONNECT, input, async (channel, db, org) => {
    const row = await ownChannel(db, org.id, channel)
    if (!row) return fail('generic')
    const { client, session } = await wahaFor(channel)
    const remote = await client.getSession(session)
    const wahaStatus = remote?.status ?? 'STOPPED'
    // O vigia desistiu de uma sessão presa: continua "erro" enquanto ela estiver presa.
    const status =
      wahaStatus === 'STARTING' && row.status === 'error' ? 'error' : channelStatusOf(wahaStatus)
    const phone = remote?.phone ?? row.phone_e164
    const statusChanged = status !== row.status
    if (statusChanged || phone !== row.phone_e164) {
      await updateChannelHealth(channel, {
        status,
        phone_e164: phone,
        ...(statusChanged ? { last_status_at: new Date().toISOString() } : {}),
      })
    }
    const qr = withQr && wahaStatus === 'SCAN_QR_CODE' ? await client.getQr(session) : undefined
    if (statusChanged) revalidatePath('/ia/canais')
    return { ok: true, status, phone, qr }
  })
}

export async function requestPairingCode(renderedOrgId: string, channelId: string, phone: string) {
  const input = z.object({ channelId: id, phone: z.string('invalidPhone') }).safeParse({
    channelId,
    phone,
  })
  return asClinic(renderedOrgId, CONNECT, input, async (data, db, org) => {
    const e164 = normalizePhone(data.phone, org.country)
    if (!e164) return fail('invalidPhone')
    if (!(await ownChannel(db, org.id, data.channelId))) return fail('generic')
    const { client, session } = await wahaFor(data.channelId)
    return { ok: true, code: await client.requestPairingCode(session, e164.slice(1)) }
  })
}

export async function renameChannel(renderedOrgId: string, channelId: string, name: string) {
  const input = z.object({ channelId: id, name: channelName }).safeParse({ channelId, name })
  return asClinic(renderedOrgId, CONNECT, input, async (data, db, org) => {
    const { error } = await db.rpc('rename_channel', {
      p_org: org.id,
      p_channel_id: data.channelId,
      p_name: data.name,
    })
    return error ? dbFail(error, org.id) : done()
  })
}

export async function reconnectChannel(
  renderedOrgId: string,
  channelId: string,
  confirmRestricted = false,
) {
  const input = z
    .object({ channelId: id, confirmed: z.boolean('generic') })
    .safeParse({ channelId, confirmed: confirmRestricted })
  return asClinic(renderedOrgId, CONNECT, input, async (data, db, org) => {
    const channel = data.channelId
    const row = await ownChannel(db, org.id, channel)
    if (!row) return fail('generic')
    const { client, session } = await wahaFor(channel)
    const remote = (await client.listSessions()).find((s) => s.name === session)
    if (!remote) return fail('sessionLost')
    // Relido agora: a tela que pediu pode ser de antes da restrição.
    const restricted = restricaoQuePedeConfirmacao(row, {
      conectado: remote.status === 'WORKING',
      confirmou: data.confirmed,
    })
    if (restricted) return fail(CODIGO_NUMERO_RESTRITO)
    if (!(await claimChannelRestart(channel, RECONNECT_EVERY_SECONDS))) {
      return done({ channelId: channel })
    }
    const failed = remote.status === 'FAILED'
    if (!failed) await client.logout(session)
    const runtime = await loadChannelRuntime(channel)
    const proxy = runtime && runtimeProxy(runtime)
    if (runtime && !proxyConfereNaConfig(remote.config, proxy)) {
      await client.updateSessionConfig(session, configComProxy(remote.config, proxy))
    }
    if (failed) await client.restart(session)
    else await client.start(session)
    await updateChannelHealth(channel, {
      status: 'connecting',
      starting_since: null,
      health_restarts: 0,
      last_status_at: new Date().toISOString(),
    })
    return done({ channelId: channel })
  })
}

export async function disconnectChannel(renderedOrgId: string, channelId: string) {
  const input = id.safeParse(channelId)
  return asClinic(renderedOrgId, DISCONNECT, input, async (channel, db, org) => {
    const { error } = await db.rpc('disconnect_channel', { p_org: org.id, p_channel_id: channel })
    if (error) return dbFail(error, org.id)
    // Daqui em diante é melhor esforço: o canal já está desligado no app.
    try {
      const { client, session } = await wahaFor(channel)
      // O apagar do WAHA já sai da conta e para a sessão; um "logout" antes só atrasa (~6 s).
      await client.deleteSession(session).catch((cause: unknown) => {
        if (!(cause instanceof WahaError && cause.code === 'waha_http_404')) throw cause
      })
    } catch {
      return done({ warning: 'wahaUnreachable' })
    }
    return done()
  })
}

export async function setChannelPaused(renderedOrgId: string, channelId: string, paused: boolean) {
  const input = z
    .object({ channelId: id, paused: z.boolean('generic') })
    .safeParse({ channelId, paused })
  return asClinic(renderedOrgId, [...CONNECT, ...DISCONNECT], input, async (data, db, org) => {
    const { error } = await db.rpc('set_channel_paused', {
      p_org: org.id,
      p_channel_id: data.channelId,
      p_paused: data.paused,
    })
    return error ? dbFail(error, org.id) : done()
  })
}
