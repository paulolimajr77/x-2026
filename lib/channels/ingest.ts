// Webhook de canal: token -> canal -> assinatura -> eventos. Sem login: quem vale é o token (só o
// hash fica no banco). A clínica vem da linha do canal; nada do corpo vira clínica. Nunca devolve
// detalhe de erro nem registra corpo, token ou segredo.
import { toAddress } from './address'
import { runAfterIngest, type AfterIngestHandlers } from './after-ingest'
import { ChannelDbError, shortErrorCode, type ChannelDb, type EventInput } from './db'
import { normalizeSentAt } from './normalize'
import { detectOptOutMarketing } from './opt-out'
import { hashWebhookToken } from './token'
import {
  inboundEventSchema,
  type ChannelAdapter,
  type ChannelKind,
  type InboundEvent,
} from './types'

export const MAX_BODY_BYTES = 1_048_576
const MAX_TOKEN_LENGTH = 100
const RETRY = { status: 503, headers: { 'Retry-After': '5' } } as const

export type WebhookDeps = {
  db: ChannelDb
  getAdapter: (kind: ChannelKind) => ChannelAdapter | undefined
  decrypt: (ciphertext: string, context: string) => string
  now: () => Date
  afterIngest: AfterIngestHandlers
  onWarn: (code: string, details: Record<string, unknown>) => void
}

export type WebhookOutcome = { status: number; headers?: Record<string, string> }

export type EventClass =
  | 'inbound_message'
  | 'owner_message'
  | 'reaction'
  | 'edited'
  | 'deleted'
  | 'status'
  | 'session'
  | 'ignored'

/** Só inbound_message, status e session têm efeito; o resto é só registrado. */
export function classifyEvent(ev: InboundEvent): EventClass {
  switch (ev.type) {
    case 'message':
      return ev.fromMe ? 'owner_message' : 'inbound_message'
    case 'message_from_owner':
      return 'owner_message'
    case 'reaction':
      return 'reaction'
    case 'message_edited':
      return 'edited'
    case 'message_deleted':
      return 'deleted'
    case 'status':
      return 'status'
    case 'session':
      return 'session'
    case 'ignored':
      return 'ignored'
  }
}

const RECORDED_ONLY: Partial<Record<EventClass, string>> = {
  owner_message: 'message_from_owner',
  reaction: 'reaction',
  edited: 'message_edited',
  deleted: 'message_deleted',
}

export async function handleWebhook(
  token: string,
  headers: Headers,
  rawBody: string,
  deps: WebhookDeps,
): Promise<WebhookOutcome> {
  if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) return { status: 413 }
  if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) return { status: 404 }
  try {
    return await processWebhook(token, headers, rawBody, deps)
  } catch {
    // Banco fora ou erro inesperado antes de haver evento: o provedor tenta de novo.
    return { ...RETRY, headers: { ...RETRY.headers } }
  }
}

async function processWebhook(
  token: string,
  headers: Headers,
  rawBody: string,
  deps: WebhookDeps,
): Promise<WebhookOutcome> {
  const { db } = deps
  const channel = await db.findChannelByTokenHash(hashWebhookToken(token))
  if (!channel) return { status: 404 }
  const note = (e: Omit<EventInput, 'channelId'>) => db.recordEvent({ channelId: channel.id, ...e })

  if (channel.status === 'disabled') {
    await note({ eventType: 'webhook', outcome: 'ignored', errorCode: 'channel_disabled' })
    return { status: 200 }
  }
  const adapter = deps.getAdapter(channel.kind)
  if (!adapter) {
    await note({ eventType: 'webhook', outcome: 'ignored', errorCode: 'no_adapter' })
    return { status: 200 }
  }

  const cipher = await db.getChannelSecret(channel.id)
  let secret: string | null = null
  if (cipher) {
    try {
      secret = deps.decrypt(cipher, `channel:${channel.organizationId}:${channel.id}`)
    } catch {
      await note({ eventType: 'webhook', outcome: 'failed', errorCode: 'secret_unreadable' })
      return { status: 401 }
    }
  }

  const req = { rawBody, headers }
  let valid = false
  try {
    valid = adapter.verify(req, secret)
  } catch {
    valid = false
  }
  if (!valid) {
    await note({ eventType: 'webhook', outcome: 'bad_signature' })
    return { status: 401 }
  }

  let parsed: InboundEvent[] = []
  try {
    parsed = adapter.parse(req)
  } catch {
    parsed = []
  }
  if (parsed.length === 0) {
    await note({ eventType: 'unparseable', outcome: 'ignored' })
    return { status: 200 }
  }

  for (const raw of parsed) {
    const checked = inboundEventSchema.safeParse(raw)
    if (!checked.success) {
      await note({ eventType: 'invalid', outcome: 'ignored', errorCode: 'invalid_event' })
      continue
    }
    const ev = checked.data
    const externalId = 'externalId' in ev ? ev.externalId : null
    try {
      await applyEvent(channel.id, channel.organizationId, ev, note, deps)
    } catch (error) {
      // Banco fora: tudo volta ao provedor. Erro permanente: anota (sem a mensagem) e segue.
      if (error instanceof ChannelDbError && error.transient) throw error
      const errorCode =
        (error instanceof ChannelDbError && shortErrorCode(error.code)) || 'internal_error'
      try {
        await note({ eventType: ev.type, externalId, outcome: 'failed', errorCode })
      } catch (noteError) {
        if (noteError instanceof ChannelDbError && noteError.transient) throw noteError
      }
    }
  }
  return { status: 200 }
}

async function applyEvent(
  channelId: string,
  organizationId: string,
  ev: InboundEvent,
  note: (e: Omit<EventInput, 'channelId'>) => Promise<void>,
  deps: WebhookDeps,
): Promise<void> {
  const { db } = deps
  const kind = classifyEvent(ev)
  const recordedOnly = RECORDED_ONLY[kind]
  if (recordedOnly) {
    const externalId = 'externalId' in ev ? ev.externalId : null
    return note({ eventType: recordedOnly, externalId, outcome: 'accepted' })
  }

  if (ev.type === 'ignored') {
    return note({
      eventType: 'ignored',
      externalId: ev.externalId,
      outcome: 'ignored',
      errorCode: shortErrorCode(ev.errorCode),
    })
  }
  if (ev.type === 'status') {
    await db.markOutboundByExternal({
      channelId,
      externalId: ev.externalId,
      status: ev.status,
      errorCode: shortErrorCode(ev.errorCode) ?? (ev.status === 'failed' ? 'provider_error' : null),
    })
    return note({ eventType: 'status', externalId: ev.externalId, outcome: 'accepted' })
  }
  if (ev.type === 'session') {
    await db.setChannelSession(channelId, ev.status, ev.phoneE164 ?? null)
    return note({ eventType: 'session', outcome: 'accepted' })
  }
  if (ev.type !== 'message') return

  const address = toAddress(ev.address.kind, ev.address.value)
  if (!address) {
    return note({
      eventType: 'message',
      externalId: ev.externalId,
      outcome: 'ignored',
      errorCode: 'invalid_address',
    })
  }
  const unknown = ev.unknownFormat === true
  if (unknown) deps.onWarn('unknown_format', { channelId, externalId: ev.externalId })

  const res = await db.ingestInbound({
    channelId,
    addressKind: address.kind,
    address: address.value,
    displayName: ev.displayName ?? null,
    externalId: ev.externalId,
    text: unknown ? '' : ev.text,
    mediaKind: unknown ? 'other' : ev.mediaKind,
    mediaMeta: unknown ? { ...ev.mediaMeta, unknown: true } : (ev.mediaMeta ?? null),
    sentAt: normalizeSentAt(ev.sentAt, deps.now()),
    mediaUrl: ev.mediaUrl ?? null,
    mediaMime: ev.mediaMime ?? null,
    mediaFilename: ev.mediaFilename ?? null,
    optOutMarketing: detectOptOutMarketing(ev.text),
  })
  if (!res.messageId || !res.conversationId || !res.contactId) {
    return note({
      eventType: 'message',
      externalId: ev.externalId,
      outcome: 'ignored',
      errorCode: 'channel_unavailable',
    })
  }
  if (res.duplicate) {
    return note({ eventType: 'message', externalId: ev.externalId, outcome: 'duplicate' })
  }
  await note({ eventType: 'message', externalId: ev.externalId, outcome: 'accepted' })
  await runAfterIngest(
    {
      channelId,
      organizationId,
      conversationId: res.conversationId,
      contactId: res.contactId,
      messageId: res.messageId,
    },
    deps.afterIngest,
    (step) => deps.onWarn('after_ingest_failed', { channelId, step }),
  )
}
