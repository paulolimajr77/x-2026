// Monta o contexto das travas a partir do que o banco devolve no instante do envio
// (`agent_send_gate_context`) e da configuração da versão do agente. Puro.
import { z } from 'zod'
import { effectiveProtection, protectionSchema } from '@/lib/channels/pacing'
import { centsAsPriceText } from '@/lib/money'
import type { GateContext } from './before-send'
import type { MensagemDaAmostra } from './interlocutor-automatico'
import { avaliarInterlocutor } from './interlocutor-automatico'
import { lastroDoContexto } from './lastro-comercial'
import { validatePromiseTable } from './promise/table'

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
  /** Fuso e moeda da clínica (o texto da IA é lido neles). */
  timezone: z.string(),
  currency: z.string(),
  /** A tabela de promessa vigente (desconto máximo, menor preço); nula = clínica sem tabela. */
  promise: z.record(z.string(), z.unknown()).nullable(),
  /** Preços do cadastro (avulso, packs, plano, escalões), em centavos: lastro do que a IA cita. */
  catalogCents: z.array(z.number().int().nonnegative()),
  /** A conversa inteira recente, com quem escreveu (lastro: quem trouxe o valor primeiro). */
  history: z.array(
    z.object({
      direction: z.enum(['in', 'out']),
      text: z.string(),
      at: z.iso.datetime({ offset: true }),
      human: z.boolean(),
    }),
  ),
  contactName: z.string().nullable(),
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

/** O que o turno sabe e o banco não: ferramentas chamadas, trechos consultados, nível do agente. */
export type GateTurn = {
  toolCalls: readonly { name: string; ok: boolean }[]
  /** O que a busca no conhecimento devolveu neste turno (também prova preço da clínica). */
  citedTexts: readonly string[]
  /** Agente Contido sem preços: valor e negociação vão à equipe. */
  commercialRestricted: boolean
  factoryNotice?: boolean
  semanticPromise?: GateContext['semanticPromise']
  /** Agenda do turno (2.11b-A PR B): se o agente a consulta e o que as ferramentas devolveram. */
  agenda?: { consulta: boolean; livres: readonly string[]; doContato: readonly string[] }
}

/** Tabela de promessa do banco; formato inválido lança (o envio é recusado, nunca solto). */
function promiseOf(raw: SendGateRaw): GateContext['promise'] {
  if (raw.promise === null) return undefined
  return { table: validatePromiseTable(raw.promise), moeda: raw.currency }
}

function lastroOf(raw: SendGateRaw, turn: GateTurn) {
  return lastroDoContexto({
    materialDaOrganizacao: [
      ...raw.catalogCents.map((c) => centsAsPriceText(c, raw.currency)),
      ...turn.citedTexts,
    ],
    ...(raw.promise !== null ? { tabela: validatePromiseTable(raw.promise) } : {}),
    contexto: {
      contact: { name: raw.contactName },
      messages: raw.history.map((h) => ({
        direction: h.direction === 'in' ? ('inbound' as const) : ('outbound' as const),
        body: h.text,
        sent_at: h.at,
        humana: h.human,
      })),
    },
    atual: { texto: null, remetente: null },
    memoriaDoModelo: [],
    moedaDaOrg: raw.currency,
  })
}

export function buildGateContext(
  raw: SendGateRaw,
  input: { now: Date; body: string; config: GateConfig; turn: GateTurn },
): GateContext {
  const promise = promiseOf(raw)
  return {
    timezone: raw.timezone,
    ...(promise ? { promise } : {}),
    lastroComercial: lastroOf(raw, input.turn),
    commercialRestricted: input.turn.commercialRestricted,
    factoryNotice: input.turn.factoryNotice,
    semanticPromise: input.turn.semanticPromise,
    turnToolCalls: input.turn.toolCalls,
    ...(input.turn.agenda ? { horariosDaAgenda: input.turn.agenda } : {}),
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
