// Job send_message: aplica a proteção de envio do canal (2.2b) e manda a mensagem.
import { z } from 'zod'
import { isInitiated, isRepeated, planSend, secondsUntilWindow } from '@/lib/agent/send-plan'
import { splitForSend } from '@/lib/agent/turn/split-message'
import type { ChannelDb } from '@/lib/channels/db'
import { createTyping } from '@/lib/channels/presenca'
import { esperaDoPedido, MAX_REENVIOS } from '@/lib/channels/reenvio-desacelerado'
import { effectiveProtection, paceDelay, type Protection } from '@/lib/channels/pacing'
import { sendOutbound, type SendDeps } from '@/lib/channels/send'
import { signText } from '@/lib/channels/signature'
import type { QueueDb } from '@/lib/queue/claim'
import type { JobHandler, JobResult } from '@/lib/queue/types'

/** O que public.send_context devolve. */
export type SendContext = {
  status: string
  authorKind: string
  channelId: string
  timezone: string
  protection: Partial<Protection>
  lastInboundAt: string | null
  lastOutboundAt: string | null
  recentTexts: string[]
  /** Desde quando a mensagem espera (o job). */
  queuedAt: string
  teamWaitMinutes: number
  /** Nome de quem escreveu, só quando a clínica liga a assinatura. */
  signatureName: string | null
  /** Por que o número não envia agora (app.channel_hold). */
  hold: 'offline' | 'restricted' | 'health' | null
  typingIndicator: boolean
  /** Divisão em bolhas da versão que escreveu (só mensagem do agente). */
  agentStyle?: { splitMessages: boolean; maxMessages: number; maxChars: number } | null
}

export type SendMessageDeps = SendDeps & {
  db: ChannelDb
  queue: QueueDb
  sendContext(organizationId: string, messageId: string): Promise<SendContext | null>
  reserve(
    channelId: string,
    initiated: boolean,
  ): Promise<{ allowed: boolean; waitSeconds: number; reason: string }>
  markRestriction(channelId: string, code: string): Promise<void>
  /** Quantas vezes o provedor já mandou ir devagar com esta mensagem; null = já não está na fila. */
  noteThrottled(organizationId: string, messageId: string): Promise<number | null>
  sleep(ms: number): Promise<void>
  now(): Date
  random?: () => number
}

const payload = z.strictObject({ messageId: z.uuid() })

// Esperas curtas pela vaga dentro do job; depois disso ele volta para a fila. Esperar muito com o
// job na mão prenderia as vagas do worker e atrasaria os envios das outras clínicas.
const MAX_INLINE_WAITS = 5
const MAX_INLINE_WAIT_MS = 15_000

const later = (retryInSeconds: number): JobResult => ({
  ok: false,
  error: null,
  retryInSeconds,
})

export function createSendMessageHandler(
  deps: SendMessageDeps,
): JobHandler<z.infer<typeof payload>> {
  return {
    kind: 'send_message',
    payload,
    async run(job) {
      const { messageId } = job.payload
      // Primeiro o contexto, filtrado pela clínica do job: sem ele não se lê nem se envia nada.
      const context = await deps.sendContext(job.organizationId, messageId)
      const row = context && (await deps.db.getOutboundMessage(messageId))
      if (!context || !row) return { ok: false, error: 'not_found' }
      if (context.status !== 'queued') return { ok: true }

      const now = deps.now()
      // Número fora do ar, restrito ou retido: espera sem gastar tentativa e nunca descarta (porte
      // do enforceHolds do Deskcomm). A mensagem da equipe espera o prazo da clínica; com a saúde
      // retida (que se solta sozinha) não há prazo. Canal desligado falha no envio, sem esperar.
      if (context.hold && row.channel.status !== 'disabled') {
        const deadline = Date.parse(context.queuedAt) + context.teamWaitMinutes * 60_000
        const expired = context.authorKind === 'user' && context.hold !== 'health'
        if (!expired || now.getTime() < deadline) return later(30)
        await deps.db.markOutbound({
          messageId,
          status: 'failed',
          externalId: null,
          // Nada saiu: código repetível. number_restricted é só a resposta do próprio WhatsApp
          // (bloqueia o "Tentar de novo" e conta na taxa de bloqueio).
          errorCode: 'channel_offline',
        })
        return { ok: true }
      }
      const protection = effectiveProtection(context.protection)
      const initiated = isInitiated(context, now)
      const text = row.text ?? ''

      // Janela de horário e repetição são só para IA e automáticas: a equipe envia quando quiser.
      if (context.authorKind !== 'user') {
        const wait = secondsUntilWindow(protection, context.timezone, initiated, now)
        if (wait > 0) return later(wait)
        if (isRepeated(text, context.recentTexts, protection)) {
          await deps.db.markOutbound({
            messageId,
            status: 'failed',
            externalId: null,
            errorCode: 'repeated_content',
          })
          return { ok: true }
        }
      }

      for (let waits = 0; ; waits += 1) {
        const reserved = await deps.reserve(context.channelId, initiated)
        const pace = paceDelay(reserved)
        if ('send' in pace) break
        if ('retryInSeconds' in pace) return later(pace.retryInSeconds)
        // Canal em pausa não se espera com o job na mão.
        const tooLong = reserved.reason === 'paused' || pace.waitMs > MAX_INLINE_WAIT_MS
        if (tooLong || waits >= MAX_INLINE_WAITS) {
          return later(Math.max(reserved.waitSeconds, 1))
        }
        await deps.sleep(pace.waitMs)
      }

      const pace = { ...protection, random: deps.random }
      const style = context.authorKind === 'agent' ? context.agentStyle : null
      // Fala do agente: a divisão é a da versão (desligada = uma bolha só).
      const bubbles = style
        ? splitForSend(text, style.splitMessages, style.maxChars, style.maxMessages).flatMap(
            (part) => planSend(part, { ...pace, maxBubbles: 1 }),
          )
        : planSend(text, pace)
      // Assina depois de dividir: o `*Nome*` no começo não desfaz o agrupamento de listas.
      const signer = context.authorKind === 'user' ? context.signatureName : null
      const outgoing = bubbles.map((b, i) => (i === 0 ? signText(signer, b.text) : b.text))
      await deps.sleep(protection.delayReadMs)
      // Daqui em diante, se o worker cair, o job não se repete.
      if (!(await deps.queue.beginEffect(job.id))) return { ok: true }
      const typing = createTyping(deps.getAdapter(row.channel.kind), context)
      const sent = await sendOutbound(deps.db, messageId, deps, {
        bubbles: outgoing,
        async beforeBubble(runtime, to, index) {
          await typing(runtime, to, true)
          await deps.sleep(bubbles[index]?.typingMs ?? 0)
        },
        async afterBubble(runtime, to) {
          await typing(runtime, to, false)
        },
      })
      if (sent.ok) return { ok: true }
      if (sent.reason === 'number_restricted' && sent.detail) {
        await deps.markRestriction(context.channelId, sent.detail)
      }
      if (sent.reason !== 'throttled') return { ok: true }
      const times = await deps.noteThrottled(job.organizationId, messageId)
      if (times === null) return { ok: true }
      if (times <= MAX_REENVIOS) return later(esperaDoPedido(sent.retryAfterMs) / 1000)
      await deps.db.markOutbound({
        messageId,
        status: 'failed',
        externalId: null,
        errorCode: 'channel_throttled',
      })
      return { ok: true }
    },
  }
}
