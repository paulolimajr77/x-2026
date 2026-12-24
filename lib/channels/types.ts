// Tipos do núcleo de canais (2.1). Puro: serve ao servidor, aos adaptadores e aos testes.
import { z } from 'zod'

export const CHANNEL_KINDS = [
  'whatsapp_waha',
  'whatsapp_meta',
  'instagram',
  'messenger',
  'telegram',
  'web_chat',
] as const
export type ChannelKind = (typeof CHANNEL_KINDS)[number]

export type ChannelStatus =
  'pending' | 'connecting' | 'connected' | 'disconnected' | 'error' | 'disabled'

const ADDRESS_KINDS = ['phone', 'telegram', 'instagram', 'messenger', 'web_visitor'] as const
export type AddressKind = (typeof ADDRESS_KINDS)[number]

const MEDIA_KINDS = [
  'none',
  'image',
  'audio',
  'video',
  'document',
  'sticker',
  'location',
  'contact',
  'other',
] as const
export type MediaKind = (typeof MEDIA_KINDS)[number]

export type Address = { kind: AddressKind; value: string }

const addressSchema = z.object({ kind: z.enum(ADDRESS_KINDS), value: z.string() })
const externalId = z.string().min(1).max(200)

export const inboundEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('message'),
    externalId,
    address: addressSchema,
    displayName: z.string().max(200).nullish(),
    text: z.string(),
    mediaKind: z.enum(MEDIA_KINDS),
    mediaMeta: z.record(z.string(), z.unknown()).nullish(),
    // Onde baixar e como se chama o arquivo (só o WAHA do canal pode ser consultado; ver waha-source).
    mediaUrl: z.string().max(2000).nullish(),
    mediaMime: z.string().max(150).nullish(),
    mediaFilename: z.string().max(255).nullish(),
    sentAt: z.coerce.date(),
    fromMe: z.boolean().optional(),
    // O adaptador não entendeu o formato: entra como "other", sem texto, e gera aviso.
    unknownFormat: z.boolean().optional(),
  }),
  // Humano da clínica respondendo pelo celular: só registrado nesta tarefa.
  z.object({
    type: z.literal('message_from_owner'),
    externalId,
    address: addressSchema,
    text: z.string(),
    sentAt: z.coerce.date(),
  }),
  z.object({ type: z.literal('reaction'), externalId }),
  z.object({ type: z.literal('message_edited'), externalId }),
  z.object({ type: z.literal('message_deleted'), externalId }),
  z.object({
    type: z.literal('status'),
    externalId,
    status: z.enum(['sent', 'delivered', 'read', 'failed']),
    errorCode: z.string().nullish(),
  }),
  z.object({
    type: z.literal('session'),
    status: z.enum(['connecting', 'connected', 'disconnected', 'error']),
    phoneE164: z.string().nullish(),
  }),
  // O adaptador descartou de propósito (grupo, lista...): só registrado, com o motivo.
  z.object({
    type: z.literal('ignored'),
    externalId: externalId.nullish(),
    errorCode: z.string(),
  }),
])
export type InboundEvent = z.infer<typeof inboundEventSchema>

/** Canal já com o segredo decifrado, só na memória e só para o adaptador. */
export type ChannelRuntime = {
  id: string
  organizationId: string
  kind: ChannelKind
  phoneE164: string | null
  config: Record<string, unknown>
  secret: string | null
}

export type WebhookRequest = { rawBody: string; headers: Headers }

export type ChannelAdapter = {
  kind: ChannelKind
  /** Confere a assinatura do provedor. Sem segredo no canal, `secret` é nulo. */
  verify(req: WebhookRequest, secret: string | null): boolean
  /** Corpo do provedor -> eventos. Pode lançar: o webhook trata como "ignorado". */
  parse(req: WebhookRequest): InboundEvent[]
  sendText(
    runtime: ChannelRuntime,
    to: Address,
    text: string,
    opts?: { replyToExternalId?: string | null },
  ): Promise<{ externalId: string }>
  /** "A escrever…" ligado ou desligado. Nem todo canal tem. */
  setTyping?(runtime: ChannelRuntime, to: Address, on: boolean): Promise<void>
}
