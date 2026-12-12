// Envio de uma mensagem de saída já na fila (status "queued"). A clínica é a da LINHA da mensagem.
// Mensagem que não está "queued" nunca é enviada de novo. Erro do provedor vira só um código curto.
import { shortErrorCode, type ChannelDb } from './db'
import type { ChannelAdapter, ChannelKind } from './types'

export type SendDeps = {
  getAdapter: (kind: ChannelKind) => ChannelAdapter | undefined
  decrypt: (ciphertext: string, context: string) => string
}

export type SendResult = { ok: true; reason?: 'already_processed' } | { ok: false; reason: string }

export async function sendOutbound(
  db: ChannelDb,
  messageId: string,
  deps: SendDeps,
): Promise<SendResult> {
  const row = await db.getOutboundMessage(messageId)
  if (!row || row.direction !== 'out') return { ok: false, reason: 'not_found' }
  if (row.status !== 'queued') return { ok: true, reason: 'already_processed' }

  const fail = async (errorCode: string): Promise<SendResult> => {
    await db.markOutbound({ messageId, status: 'failed', externalId: null, errorCode })
    return { ok: false, reason: errorCode }
  }

  const { channel } = row
  if (channel.status === 'disabled') return fail('channel_disabled')
  const adapter = deps.getAdapter(channel.kind)
  if (!adapter) return fail('no_adapter')

  let externalId: string
  try {
    const cipher = await db.getChannelSecret(channel.id)
    const secret = cipher
      ? deps.decrypt(cipher, `channel:${row.organizationId}:${channel.id}`)
      : null
    const sent = await adapter.sendText(
      {
        id: channel.id,
        organizationId: row.organizationId,
        kind: channel.kind,
        phoneE164: channel.phoneE164,
        config: channel.config,
        secret,
      },
      row.to,
      row.text ?? '',
      { replyToExternalId: row.replyToExternalId },
    )
    externalId = sent.externalId
  } catch (error) {
    // Nunca o corpo do erro: só um código curto, se o adaptador deu um válido.
    return fail(shortErrorCode((error as { code?: unknown } | null)?.code) ?? 'send_failed')
  }
  await db.markOutbound({ messageId, status: 'sent', externalId, errorCode: null })
  return { ok: true }
}
