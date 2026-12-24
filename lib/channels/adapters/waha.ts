// Adaptador do WhatsApp por QR code (WAHA): assinatura, leitura do webhook e envio de texto.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { nomeDeArquivoLimpo } from '@/lib/messaging/media/nome-de-arquivo'
import { phoneVariants } from '../address'
import { normalizeSentAt } from '../normalize'
import type { Address, ChannelAdapter, InboundEvent, MediaKind } from '../types'
import { canonicalMessageId, createWahaClient, phoneFromJid, WahaError } from '../waha-client'

type WahaRuntime = { baseUrl: string; apiKey: string; session: string }

const envelopeSchema = z.looseObject({
  event: z.string(),
  me: z.looseObject({ id: z.string() }).nullish(),
  payload: z.looseObject({}),
})

const messageSchema = z.looseObject({
  from: z.string().nullish(),
  to: z.string().nullish(),
  fromMe: z.boolean().nullish(),
  body: z.string().nullish(),
  hasMedia: z.boolean().nullish(),
  media: z
    .looseObject({
      mimetype: z.string().nullish(),
      url: z.string().nullish(),
      filename: z.string().nullish(),
    })
    .nullish(),
  mediaUrl: z.string().nullish(),
  location: z.unknown().optional(),
  vCards: z.array(z.unknown()).nullish(),
  _data: z
    .looseObject({
      pushName: z.string().nullish(),
      key: z.looseObject({ remoteJidAlt: z.string().nullish() }).nullish(),
      message: z.looseObject({ stickerMessage: z.unknown().optional() }).nullish(),
    })
    .nullish(),
})
type Message = z.infer<typeof messageSchema>

const ACKS: Record<string, 'sent' | 'delivered' | 'read' | 'failed'> = {
  SERVER: 'sent',
  DEVICE: 'delivered',
  READ: 'read',
  PLAYED: 'read',
  ERROR: 'failed',
}

export const SESSION_STATES: Record<string, 'connecting' | 'connected' | 'disconnected' | 'error'> =
  {
    STOPPED: 'disconnected',
    STARTING: 'connecting',
    SCAN_QR_CODE: 'connecting',
    WORKING: 'connected',
    FAILED: 'error',
  }

const ignored = (externalId: string | null, errorCode: string) => ({
  type: 'ignored' as const,
  externalId,
  errorCode,
})

const shorter = (value: string | null | undefined, max: number) =>
  value && value.length <= max ? value : null

function mediaKind(p: Message): MediaKind {
  if (p._data?.message?.stickerMessage) return 'sticker'
  const mime = p.media?.mimetype
  if (mime) {
    const family = mime.split('/')[0]
    return family === 'image' || family === 'audio' || family === 'video' ? family : 'document'
  }
  if (p.location) return 'location'
  if (p.vCards?.length) return 'contact'
  return p.hasMedia ? 'other' : 'none'
}

/** Telefone do contato, ou o motivo para ignorar a conversa. */
function contactPhone(chat: string, p: Message): { phone: string } | { skip: string } {
  if (chat.endsWith('@g.us')) return { skip: 'group' }
  if (chat.endsWith('@newsletter')) return { skip: 'newsletter' }
  if (chat.endsWith('@broadcast')) return { skip: 'broadcast' }
  // @lid é um id anônimo: só vale o telefone real que vier ao lado.
  const lid = chat.endsWith('@lid')
  const phone = phoneFromJid(lid ? p._data?.key?.remoteJidAlt : chat)
  if (phone) return { phone }
  return { skip: lid ? 'lid_unresolved' : 'unsupported_chat' }
}

function parseMessage(id: string | null, payload: Record<string, unknown>): unknown {
  const p = messageSchema.parse(payload)
  // No NOWEB o fromMe vem sem "to": o chat está no id composto ("true_<chat>_<id>").
  const fromId = /^true_([^_]+@[^_]+)_/.exec(String(payload.id))?.[1]
  const chat = p.fromMe ? (p.to ?? fromId ?? p.from) : p.from
  if (!chat) return ignored(id, 'no_chat')
  const who = contactPhone(chat, p)
  if ('skip' in who) return ignored(id, who.skip)

  const base = {
    externalId: id,
    address: { kind: 'phone', value: who.phone },
    text: p.body ?? '',
    sentAt: normalizeSentAt(payload.timestamp, new Date()),
  }
  if (p.fromMe) return { type: 'message_from_owner', ...base }
  const kind = mediaKind(p)
  return {
    type: 'message',
    ...base,
    displayName: p._data?.pushName?.slice(0, 200) ?? null,
    mediaKind: kind,
    // WAHA novo: payload.media.url; legado: payload.mediaUrl.
    // Acima do teto do evento a mídia fica sem guarda, mas a mensagem entra.
    mediaUrl: shorter(p.mediaUrl ?? p.media?.url, 2000),
    mediaMime: shorter(p.media?.mimetype, 150),
    mediaFilename: nomeDeArquivoLimpo(p.media?.filename),
    ...(!base.text && kind === 'none' ? { unknownFormat: true } : {}),
  }
}

/** O webhook revalida cada evento com inboundEventSchema: id ausente vira "invalid_event" lá. */
function parseEvents(rawBody: string): unknown[] {
  const { event, me, payload } = envelopeSchema.parse(JSON.parse(rawBody.replace(/^\uFEFF/, '')))
  const id = canonicalMessageId(payload.id)
  if (event === 'message' || event === 'message.any') return [parseMessage(id, payload)]
  if (event === 'message.ack') {
    const status = ACKS[String(payload.ackName)]
    return [status ? { type: 'status', externalId: id, status } : ignored(id, 'ack_ignored')]
  }
  if (event === 'session.status') {
    const state = String(payload.status)
    const status = SESSION_STATES[state.startsWith('PASSKEY_') ? 'SCAN_QR_CODE' : state]
    return status ? [{ type: 'session', status, phoneE164: phoneFromJid(me?.id) }] : []
  }
  return []
}

export function createWahaAdapter(
  options: {
    requireSignature?: boolean
    loadRuntime?: (channelId: string) => Promise<WahaRuntime | null>
    fetchImpl?: typeof fetch
  } = {},
): ChannelAdapter {
  // Ligar, enviar e desligar o "digitando" perguntam o mesmo número: o WhatsApp responde uma vez.
  const known = new Map<string, string>()

  async function chatOf(channelId: string, to: Address) {
    if (to.kind !== 'phone') throw new WahaError('invalid_address')
    const server = await options.loadRuntime?.(channelId)
    if (!server) throw new WahaError('waha_not_configured')
    const client = createWahaClient(server, options.fetchImpl)
    const digits = to.value.slice(1)
    // Celular BR tem duas grafias: o WhatsApp diz qual existe.
    const key = `${server.session}:${digits}`
    let chatId = known.get(key)
    if (!chatId && phoneVariants(to.value).length > 1) {
      chatId = (await client.checkExists(server.session, digits)) ?? undefined
      if (known.size >= 500) known.clear()
      if (chatId) known.set(key, chatId)
    }
    return { client, session: server.session, chatId: chatId ?? `${digits}@c.us` }
  }

  return {
    kind: 'whatsapp_waha',

    verify(req, secret) {
      const header = req.headers.get('x-webhook-hmac')
      if (header === null) return !options.requireSignature
      if (!secret) return false
      const expected = Buffer.from(
        createHmac('sha512', secret).update(Buffer.from(req.rawBody, 'utf8')).digest('hex'),
      )
      const given = Buffer.from(header)
      return given.length === expected.length && timingSafeEqual(given, expected)
    },

    parse: (req) => parseEvents(req.rawBody) as InboundEvent[],

    async sendText(runtime, to, text, opts) {
      const { client, session, chatId } = await chatOf(runtime.id, to)
      const externalId = await client.sendText(session, chatId, text, opts?.replyToExternalId)
      return { externalId }
    },

    async setTyping(runtime, to, on) {
      const { client, session, chatId } = await chatOf(runtime.id, to)
      await client.setTyping(session, chatId, on)
    },
  }
}
