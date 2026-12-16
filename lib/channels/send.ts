// Envio de uma mensagem de saída já na fila (status "queued"). A clínica é a da LINHA da mensagem.
// Mensagem que não está "queued" nunca é enviada de novo. Erro do provedor vira só um código curto.
import { shortErrorCode, type ChannelDb } from './db'
import type { Address, ChannelAdapter, ChannelKind, ChannelRuntime } from './types'

export type SendDeps = {
  getAdapter: (kind: ChannelKind) => ChannelAdapter | undefined
  decrypt: (ciphertext: string, context: string) => string
}

type BubbleHook = (runtime: ChannelRuntime, to: Address, index: number) => Promise<void>

/** Várias mensagens no lugar de uma; a linha guarda o id da ÚLTIMA. */
export type SendOptions = {
  bubbles?: string[]
  beforeBubble?: BubbleHook
  afterBubble?: BubbleHook
}

export type SendResult =
  | { ok: true; reason?: 'already_processed' }
  /** `detail`: 463/475; `retryAfterMs`: a mensagem continua `queued` (throttled). */
  | { ok: false; reason: string; detail?: string; retryAfterMs?: number }

export async function sendOutbound(
  db: ChannelDb,
  messageId: string,
  deps: SendDeps,
  opts: SendOptions = {},
): Promise<SendResult> {
  const row = await db.getOutboundMessage(messageId)
  if (!row || row.direction !== 'out') return { ok: false, reason: 'not_found' }
  if (row.status !== 'queued') return { ok: true, reason: 'already_processed' }

  const fail = async (errorCode: string) => {
    await db.markOutbound({ messageId, status: 'failed', externalId: null, errorCode })
    return { ok: false as const, reason: errorCode }
  }

  const { channel } = row
  if (channel.status === 'disabled') return fail('channel_disabled')
  const adapter = deps.getAdapter(channel.kind)
  if (!adapter) return fail('no_adapter')

  const bubbles = opts.bubbles?.length ? opts.bubbles : [row.text ?? '']
  let externalId = ''
  let sentBubbles = 0
  try {
    const cipher = await db.getChannelSecret(channel.id)
    const secret = cipher
      ? deps.decrypt(cipher, `channel:${row.organizationId}:${channel.id}`)
      : null
    const runtime = {
      id: channel.id,
      organizationId: row.organizationId,
      kind: channel.kind,
      phoneE164: channel.phoneE164,
      config: channel.config,
      secret,
    }
    for (const [index, text] of bubbles.entries()) {
      await opts.beforeBubble?.(runtime, row.to, index)
      const sent = await adapter.sendText(runtime, row.to, text, {
        replyToExternalId: index === 0 ? row.replyToExternalId : null,
      })
      externalId = sent.externalId
      sentBubbles += 1
      await opts.afterBubble?.(runtime, row.to, index)
    }
  } catch (error) {
    // Parte já chegou: não se repete nem se diz "enviada".
    if (sentBubbles > 0) return fail('partial_send')
    const thrown = error as { code?: unknown; detail?: string; retryAfterMs?: number } | null
    // O provedor mandou ir devagar: nada saiu, a linha fica na fila para o mesmo job.
    if (thrown?.code === 'throttled') {
      return { ok: false, reason: 'throttled', retryAfterMs: thrown.retryAfterMs }
    }
    // Nunca o corpo do erro: só um código curto, se o adaptador deu um válido.
    const failed = await fail(shortErrorCode(thrown?.code) ?? 'send_failed')
    return { ...failed, detail: thrown?.detail }
  }
  // A mensagem já saiu: perder esta gravação mostraria "falhou" e convidaria a mandar de novo.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await db.markOutbound({ messageId, status: 'sent', externalId, errorCode: null })
      break
    } catch (error) {
      if (attempt >= 3) throw error
    }
  }
  return { ok: true }
}
