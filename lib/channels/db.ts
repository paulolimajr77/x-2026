// Acesso ao banco do núcleo de canais, com o cliente de serviço (o webhook não tem sessão).
// A clínica nunca é argumento: as funções do banco a leem da linha do canal; as leituras abaixo
// filtram pela clínica da própria mensagem.
import type { Json } from '@/lib/supabase/database.types'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { Address, AddressKind, ChannelKind, ChannelStatus, MediaKind } from './types'

export class ChannelDbError extends Error {
  constructor(
    message: string,
    readonly transient: boolean,
    /** Só o código curto do banco (ex.: 23505, p0001), nunca o texto do erro. */
    readonly code?: string,
  ) {
    super(message)
    this.name = 'ChannelDbError'
  }
}

const SHORT_CODE = /^[a-z0-9_]{1,40}$/

/** Valor -> código curto seguro (minúsculo) para gravar em error_code; senão null. */
export function shortErrorCode(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const code = value.toLowerCase()
  return SHORT_CODE.test(code) ? code : null
}

export type ChannelRow = {
  id: string
  organizationId: string
  kind: ChannelKind
  status: ChannelStatus
  phoneE164: string | null
  config: Record<string, unknown>
}

export type OutboundRow = {
  id: string
  organizationId: string
  status: string
  text: string | null
  direction: 'in' | 'out'
  replyToExternalId: string | null
  channel: ChannelRow
  to: Address
}

export type IngestInput = {
  channelId: string
  addressKind: AddressKind
  address: string
  displayName?: string | null
  externalId: string
  text: string
  mediaKind: MediaKind
  mediaMeta?: Record<string, unknown> | null
  /** Pede a guarda do arquivo na mesma gravação da mensagem (job media_persist). */
  mediaUrl?: string | null
  mediaMime?: string | null
  mediaFilename?: string | null
  sentAt: Date
  optOutMarketing: boolean
}

export type IngestResult = {
  messageId: string | null
  conversationId: string | null
  contactId: string | null
  duplicate: boolean
}

export type EventInput = {
  channelId: string
  eventType: string
  externalId?: string | null
  outcome: 'accepted' | 'duplicate' | 'ignored' | 'bad_signature' | 'failed'
  errorCode?: string | null
}

export type ChannelDb = {
  findChannelByTokenHash(hash: string): Promise<ChannelRow | null>
  getChannelSecret(channelId: string): Promise<string | null>
  ingestInbound(input: IngestInput): Promise<IngestResult>
  markOutboundByExternal(input: {
    channelId: string
    externalId: string
    status: 'sent' | 'delivered' | 'read' | 'failed'
    errorCode?: string | null
  }): Promise<void>
  setChannelSession(
    channelId: string,
    status: ChannelStatus,
    phoneE164?: string | null,
  ): Promise<void>
  recordEvent(input: EventInput): Promise<void>
  getOutboundMessage(messageId: string): Promise<OutboundRow | null>
  markOutbound(input: {
    messageId: string
    status: 'sent' | 'delivered' | 'read' | 'failed'
    externalId: string | null
    errorCode: string | null
  }): Promise<void>
}

type PgError = { code?: string | null }
type PgResult<T> = { data: T; error: PgError | null }

// Sem código (rede) ou classe 08/53/57 ou erro de conexão do PostgREST: vale tentar de novo.
function isTransient(code: string | null | undefined): boolean {
  return !code || /^(08|53|57)/.test(code) || /^PGRST00[0-3]$/.test(code)
}

async function run<T>(query: PromiseLike<PgResult<T>>): Promise<T> {
  let res: PgResult<T>
  try {
    res = await query
  } catch {
    throw new ChannelDbError('channel_db_unreachable', true)
  }
  if (res.error) {
    const code = res.error.code ?? undefined
    throw new ChannelDbError(
      'channel_db_error',
      isTransient(code),
      shortErrorCode(code) ?? undefined,
    )
  }
  return res.data
}

function asConfig(value: Json): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function toChannelRow(r: {
  id: string
  organization_id: string
  kind: string
  status: string
  phone_e164: string | null
  config: Json
}): ChannelRow {
  return {
    id: r.id,
    organizationId: r.organization_id,
    kind: r.kind as ChannelKind,
    status: r.status as ChannelStatus,
    phoneE164: r.phone_e164,
    config: asConfig(r.config),
  }
}

const CHANNEL_COLUMNS = 'id, organization_id, kind, status, phone_e164, config'

export function createChannelDb(client: AppSupabaseClient): ChannelDb {
  return {
    async findChannelByTokenHash(hash) {
      const row = await run(
        client
          .from('channels')
          .select(CHANNEL_COLUMNS)
          .eq('webhook_token_hash', hash)
          .maybeSingle(),
      )
      return row ? toChannelRow(row) : null
    },

    async getChannelSecret(channelId) {
      const data = await run(client.rpc('get_channel_secret', { p_channel_id: channelId }))
      return data || null
    },

    async ingestInbound(i) {
      const rows = await run(
        client.rpc('ingest_inbound_message', {
          p_channel_id: i.channelId,
          p_address_kind: i.addressKind,
          p_address: i.address,
          p_display_name: i.displayName ?? null,
          p_external_id: i.externalId,
          p_text: i.text,
          p_media_kind: i.mediaKind,
          p_media_meta: (i.mediaMeta as Json | null | undefined) ?? null,
          p_sent_at: i.sentAt.toISOString(),
          p_opt_out_marketing: i.optOutMarketing,
          p_media_url: i.mediaUrl ?? null,
          p_media_mime: i.mediaMime ?? null,
          p_media_filename: i.mediaFilename ?? null,
        }),
      )
      // A função devolve uma linha de nulos quando o canal não existe ou está desligado.
      const r: {
        message_id: string | null
        conversation_id: string | null
        contact_id: string | null
        duplicate: boolean
      } | null = rows?.[0] ?? null
      return {
        messageId: r?.message_id ?? null,
        conversationId: r?.conversation_id ?? null,
        contactId: r?.contact_id ?? null,
        duplicate: r?.duplicate ?? false,
      }
    },

    async markOutboundByExternal(i) {
      await run(
        client.rpc('mark_outbound_result_by_external', {
          p_channel_id: i.channelId,
          p_external_id: i.externalId,
          p_status: i.status,
          p_error_code: i.errorCode ?? null,
        }),
      )
    },

    async setChannelSession(channelId, status, phoneE164) {
      await run(
        client
          .from('channels')
          .update({
            status,
            last_status_at: new Date().toISOString(),
            ...(status === 'connecting' ? {} : { starting_since: null, health_restarts: 0 }),
            ...(phoneE164 ? { phone_e164: phoneE164 } : {}),
          })
          .eq('id', channelId)
          // Evento atrasado do provedor não religa canal que a clínica desligou.
          .neq('status', 'disabled'),
      )
    },

    async recordEvent(e) {
      await run(
        client.rpc('record_channel_event', {
          p_channel_id: e.channelId,
          p_event_type: e.eventType,
          p_external_id: e.externalId ?? null,
          p_outcome: e.outcome,
          p_error_code: e.errorCode ?? null,
        }),
      )
    },

    async getOutboundMessage(messageId) {
      const m = await run(
        client
          .from('messages')
          .select(
            'id, organization_id, conversation_id, direction, status, message_text, reply_to_message_id',
          )
          .eq('id', messageId)
          .maybeSingle(),
      )
      if (!m) return null
      // Daqui em diante tudo filtra pela clínica da própria mensagem.
      const org = m.organization_id
      const conv = await run(
        client
          .from('conversations')
          .select('channel_id, contact_id')
          .eq('id', m.conversation_id)
          .eq('organization_id', org)
          .maybeSingle(),
      )
      if (!conv) return null
      const [channel, contact, reply] = await Promise.all([
        run(
          client
            .from('channels')
            .select(CHANNEL_COLUMNS)
            .eq('id', conv.channel_id)
            .eq('organization_id', org)
            .maybeSingle(),
        ),
        run(
          client
            .from('contacts')
            .select('address_kind, address')
            .eq('id', conv.contact_id)
            .eq('organization_id', org)
            .maybeSingle(),
        ),
        m.reply_to_message_id
          ? run(
              client
                .from('messages')
                .select('external_id')
                .eq('id', m.reply_to_message_id)
                .eq('organization_id', org)
                .maybeSingle(),
            )
          : Promise.resolve(null),
      ])
      if (!channel || !contact) return null
      return {
        id: m.id,
        organizationId: org,
        status: m.status,
        text: m.message_text,
        direction: m.direction === 'in' ? 'in' : 'out',
        replyToExternalId: reply?.external_id ?? null,
        channel: toChannelRow(channel),
        to: { kind: contact.address_kind as AddressKind, value: contact.address },
      }
    },

    async markOutbound(i) {
      await run(
        client.rpc('mark_outbound_result', {
          p_message_id: i.messageId,
          p_status: i.status,
          p_external_id: i.externalId,
          p_error_code: i.errorCode,
        }),
      )
    },
  }
}
