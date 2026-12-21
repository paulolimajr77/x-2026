// Monta o contexto das travas a partir do que o banco devolve no instante do envio
// (`agent_send_gate_context`) e da configuração da versão do agente. Puro.
import { z } from 'zod'
import { effectiveProtection, protectionSchema } from '@/lib/channels/pacing'
import type { GateContext } from './before-send'
import type { MensagemDaAmostra } from './interlocutor-automatico'
import { avaliarInterlocutor } from './interlocutor-automatico'

const MS_POR_MINUTO = 60_000

/** O jsonb de `public.agent_send_gate_context` (lido com `parse`: formato errado lança). */
export const sendGateRawSchema = z.object({
  stop: z.object({
    optedOut: z.boolean(),
    reason: z.enum(['contato_bloqueado', 'contato_interno', 'atendimento_com_humano']).nullable(),
  }),
  protection: protectionSchema.catch({}),
  lastInboundAt: z.iso.datetime({ offset: true }).nullable(),
  agentReplies: z.array(z.object({ at: z.iso.datetime({ offset: true }) })),
  recentMessages: z.array(
    z.object({
      from: z.enum(['patient', 'agent', 'team', 'automation']),
      text: z.string(),
      at: z.iso.datetime({ offset: true }),
    }),
  ),
  channelTexts: z.array(z.string()),
  disclosure: z.object({ text: z.string().nullable(), isFirstOutbound: z.boolean() }),
})
export type SendGateRaw = z.infer<typeof sendGateRawSchema>

/** O que a versão do agente decide (`reply_cap_*`). */
export type GateConfig = { replyCapCount: number; replyCapMinutes: number }

/**
 * Teto de respostas: conta as respostas da IA no banco dentro da janela, inclusive as bolhas já
 * na fila deste turno (a contagem é do envio, não do começo do turno).
 */
function respostasNaJanela(raw: SendGateRaw, now: Date, config: GateConfig) {
  const desde = now.getTime() - config.replyCapMinutes * MS_POR_MINUTO
  const dentro = raw.agentReplies.map((r) => new Date(r.at)).filter((at) => at.getTime() > desde)
  const maisAntiga = dentro.reduce<Date | null>(
    (acc, at) => (acc === null || at < acc ? at : acc),
    null,
  )
  return {
    porConversa: config.replyCapCount,
    janelaMinutos: config.replyCapMinutes,
    naJanela: dentro.length,
    maisAntigaEm: maisAntiga,
  }
}

/** Robô do outro lado: as últimas falas dos dois lados passam pela régua do Deskcomm. */
function quadroDoInterlocutor(raw: SendGateRaw) {
  const amostra: MensagemDaAmostra[] = raw.recentMessages.map((m) => ({
    direction: m.from === 'patient' ? 'inbound' : 'outbound',
    body: m.text,
    sentAt: new Date(m.at),
    sentVia: m.from === 'agent' ? 'ai' : null,
  }))
  const { pistas, familias } = avaliarInterlocutor(amostra)
  return {
    naoConferido: false,
    pistas,
    familias,
    recebidas: amostra.filter((m) => m.direction === 'inbound').length,
  }
}

export function buildGateContext(
  raw: SendGateRaw,
  input: { now: Date; body: string; config: GateConfig },
): GateContext {
  return {
    now: input.now,
    body: input.body,
    stop: raw.stop,
    protection: effectiveProtection(raw.protection),
    channelTexts: raw.channelTexts,
    tetoDeRespostas: respostasNaJanela(raw, input.now, input.config),
    interlocutorAutomatico: quadroDoInterlocutor(raw),
    // Apresentação de fábrica: acrescenta no início da 1.ª mensagem ao contato.
    disclosure: {
      template: raw.disclosure.text,
      isFirstOutbound: raw.disclosure.isFirstOutbound,
      mode: 'inject',
    },
  }
}
