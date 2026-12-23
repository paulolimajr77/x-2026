// Cadeia de travas antes de enviar (2.13; porte do before-send do Deskcomm): o ponto entre a
// decisão do modelo (`send_message`) e a fila de envio. Cada trava pode VETAR e a razão volta AO
// MODELO como erro que ensina; só se todas passarem o texto vai para a fila. A ordem é constante
// no código DE PROPÓSITO (e versionada): "stop primeiro" é invariante de segurança, e mudar a ordem
// sem subir a versão derruba `before-send-chain-shape.test.ts`. As travas de cada PR da 2.13 entram
// aqui: A (contagem e estado), B (conteúdo e dinheiro), C (consulta e camadas), F (decisão).
import { isRepeated } from '@/lib/agent/send-plan'
import type { Protection } from '@/lib/channels/pacing'
import { bodyContainsDisclosure, prependDisclosure, type DisclosureMode } from './disclosure'
import {
  CODIGO_DO_INTERLOCUTOR_AUTOMATICO,
  interlocutorAutomaticoGate,
  type QuadroDoInterlocutor,
} from './interlocutor-automatico'
import { isWindowOpen } from './messaging-window'
import {
  agendaStallGate,
  casePromiseGate,
  clinicalClaimGate,
  commercialRestrictionGate,
  healthDataGate,
  horarioDaAgendaGate,
  internalVocabularyGate,
  registroSemEfeitoGate,
} from './gates-de-conteudo'
import { concessaoSemLastroGate, promiseGate, semanticPromiseGate } from './gates-de-dinheiro'
import type { PromiseClassification } from './promise/semantic'
import type { LastroComercial } from './lastro-comercial'
import type { PromiseTable } from './promise/table'
import {
  CODIGO_DO_TETO_DE_RESPOSTAS,
  tetoDeRespostasGate,
  type RespostasDaConversa,
} from './teto-de-respostas'

/** Sobe a cada trava nova ou mudança de ordem; o teste de forma cobra. */
export const BEFORE_SEND_CHAIN_VERSION = 4

/** POR QUE o `stop` veta (o código vai ao modelo e ao rastro: é contrato). */
export type MotivoDoStop = 'contato_bloqueado' | 'contato_interno' | 'atendimento_com_humano'

/** O que as travas enxergam: lido UMA vez no instante do envio (`agent_send_gate_context`). */
export interface GateContext {
  now: Date
  /** Texto candidato (as travas seguintes veem o texto já emendado). */
  body: string
  /** Opt-out, contato interno, conversa assumida ou pausada: relido no envio. */
  stop: { optedOut: boolean; reason: MotivoDoStop | null }
  /** Proteção do número (repetição e ritmo), como o envio a lê. */
  protection: Protection
  /** Últimas falas da IA no número (todas as conversas), das mais novas para as mais antigas. */
  channelTexts: readonly string[]
  /** Último recebido do contato; só o canal oficial usa a janela de 24 h (3.15). */
  messagingWindow?: { lastInboundAt: Date | null; isTemplate?: boolean }
  tetoDeRespostas?: RespostasDaConversa
  interlocutorAutomatico?: QuadroDoInterlocutor
  disclosure: { template: string | null; isFirstOutbound: boolean; mode: DisclosureMode }
  /** Fuso da clínica: o "dia 15/10 às 9h" do texto é lido nele. */
  timezone?: string
  /** Tabela de promessa da clínica (desconto máximo, menor preço) e a moeda dela. */
  promise?: { table: PromiseTable; moeda?: string }
  /** Quem escreveu cada valor primeiro (clínica ou paciente), para a condição sem lastro. */
  lastroComercial?: LastroComercial
  /** Aviso de fábrica do motor (passagem a uma pessoa): é igual para todos, a repetição não vale. */
  factoryNotice?: boolean
  /** Agente Contido, sem preços: valor e negociação são da equipe. */
  commercialRestricted?: boolean
  /** A IA consulta agenda neste turno: os instantes que as ferramentas devolveram (find_free_slots, my_appointments). */
  horariosDaAgenda?: { consulta: boolean; livres: readonly string[]; doContato: readonly string[] }
  /** Veredito do juiz de promessa sobre a candidata; ausente = camada desligada. */
  semanticPromise?: PromiseClassification | null
  /** Ferramentas chamadas neste turno (o "já registrei" só vale com escrita que teve efeito). */
  turnToolCalls?: readonly { name: string; ok: boolean }[]
}

export type GateVerdict =
  | {
      pass: true
      amendBody?: string
      /** A trava não se aplica aqui (registrado no rastro: um "passou" mudo apagaria a diferença). */
      skipped?: 'not_applicable' | 'nao_conferido'
    }
  | {
      pass: false
      code: string
      reason: string
      nextAllowedAt?: Date
      /** Números e rótulos curtos; NUNCA o corpo da mensagem. */
      detail?: Record<string, string | number>
    }

export interface Gate {
  readonly name: string
  evaluate(ctx: GateContext): GateVerdict
}

/**
 * Vetos que mandam PARAR, não reescrever: reescrever o texto não muda o veredito deles (a razão de
 * cada um diz "encerre o turno"). O turno mudo não pede nova tentativa ao modelo por causa deles.
 */
export const VETOS_IRREVOGAVEIS: ReadonlySet<string> = new Set<string>([
  'contato_bloqueado',
  'contato_interno',
  'atendimento_com_humano',
  'lgpd_anonymized',
  'lgpd_missing_legal_basis',
  CODIGO_DO_TETO_DE_RESPOSTAS,
  CODIGO_DO_INTERLOCUTOR_AUTOMATICO,
])

/** Gate 1: opt-out, contato interno, conversa com a equipe. Irrevogável e sempre o primeiro. */
const stopGate: Gate = {
  name: 'stop',
  evaluate: (ctx) => {
    if (!ctx.stop.optedOut) return { pass: true }
    if (ctx.stop.reason === 'contato_interno') {
      return {
        pass: false,
        code: 'contato_interno',
        reason:
          'este contato é INTERNO (tem uma etiqueta da lista de contatos internos da clínica): ' +
          'não recebe atendimento automático. Encerre o turno sem tentar de novo.',
      }
    }
    if (ctx.stop.reason === 'atendimento_com_humano') {
      return {
        pass: false,
        code: 'atendimento_com_humano',
        reason:
          'o atendimento automático está pausado porque a conversa foi passada para a equipe ' +
          '(ou está em pausa): o contato NÃO pediu para sair. Encerre o turno sem tentar de novo.',
      }
    }
    return {
      pass: false,
      code: 'contato_bloqueado',
      reason:
        'o contato pediu para sair do atendimento automático (opt-out irrevogável): não é ' +
        'possível enviar nada a ele. Encerre o turno sem tentar de novo.',
    }
  },
}

/**
 * Gate 2: LGPD/RGPD. O Clinic-AI ainda não anonimiza contato (3.18) nem prospecta (2.20): a trava
 * ocupa o lugar na ordem e registra "não se aplica"; as duas checagens (anonimizado e 1.º toque de
 * prospecção sem base legal) ligam nessas tarefas.
 */
const lgpdGate: Gate = { name: 'lgpd', evaluate: () => ({ pass: true, skipped: 'not_applicable' }) }

/**
 * Gate 3: ritmo anti-bloqueio do número. A regra já vale no envio (2.2r: janela de horário,
 * descanso, reserva do ritmo e adiamento sem descartar a mensagem); duplicá-la aqui contaria duas
 * vezes. Fica na ordem registrando "não se aplica" para o rastro mostrar que ela existe.
 */
const pacingGate: Gate = {
  name: 'pacing',
  evaluate: () => ({ pass: true, skipped: 'not_applicable' }),
}

/** Gate 4: janela de 24 h do canal oficial. WAHA fala livre; liga na 3.15. */
export const messagingWindowGate: Gate = {
  name: 'messaging_window',
  evaluate: (ctx) => {
    if (ctx.messagingWindow === undefined) return { pass: true, skipped: 'not_applicable' }
    if (ctx.messagingWindow.isTemplate === true) return { pass: true }
    if (isWindowOpen(ctx.now, ctx.messagingWindow.lastInboundAt)) return { pass: true }
    return {
      pass: false,
      code: 'messaging_window_closed',
      reason:
        'a janela de 24 horas com este contato fechou; o canal vai recusar texto livre. ' +
        'Encerre o turno sem enviar.',
    }
  },
}

/** Gate 7: a mesma mensagem (ou quase) em massa no número é gatilho de banimento. */
const spinningGate: Gate = {
  name: 'spinning',
  evaluate: (ctx) =>
    ctx.factoryNotice === true
      ? { pass: true, skipped: 'not_applicable' }
      : isRepeated(ctx.body, [...ctx.channelTexts], ctx.protection)
        ? {
            pass: false,
            code: 'spinning',
            reason:
              'esta mensagem é igual (ou quase) a outras que este número já enviou; varie o texto ' +
              'com as palavras desta conversa, sem repetir o molde.',
          }
        : { pass: true },
}

/** Gate último: a 1.ª mensagem a um contato se apresenta como assistente virtual. */
const disclosureGate: Gate = {
  name: 'disclosure',
  evaluate: (ctx) => {
    const { template, isFirstOutbound, mode } = ctx.disclosure
    if (template === null || !isFirstOutbound) return { pass: true }
    if (bodyContainsDisclosure(ctx.body, template)) return { pass: true }
    if (mode === 'inject') return { pass: true, amendBody: prependDisclosure(ctx.body, template) }
    return {
      pass: false,
      code: 'disclosure_required',
      reason:
        'a 1.ª mensagem a um contato novo precisa se apresentar como assistente virtual antes de ' +
        `qualquer outra coisa; inclua no início: "${template.trim()}"`,
    }
  },
}

export const BEFORE_SEND_GATES: readonly Gate[] = [
  stopGate,
  lgpdGate,
  pacingGate,
  messagingWindowGate,
  tetoDeRespostasGate,
  interlocutorAutomaticoGate,
  spinningGate,
  promiseGate,
  concessaoSemLastroGate,
  semanticPromiseGate,
  casePromiseGate,
  internalVocabularyGate,
  clinicalClaimGate,
  healthDataGate,
  commercialRestrictionGate,
  agendaStallGate,
  horarioDaAgendaGate,
  registroSemEfeitoGate,
  disclosureGate,
]

/** Uma linha do rastro: um registro por trava avaliada na tentativa. Nunca leva o corpo. */
export interface GateTraceEntry {
  gate: string
  verdict: 'pass' | 'veto' | 'skipped'
  code?: string
}

export type BeforeSendResult =
  | { status: 'ok'; body: string; trace: GateTraceEntry[] }
  | {
      status: 'vetoed'
      gate: string
      code: string
      /** Erro que ensina, em português, devolvido ao modelo. */
      message: string
      nextAllowedAt?: Date
      detail?: Record<string, string | number>
      trace: GateTraceEntry[]
    }

/**
 * Avalia a cadeia (pura). O 1.º veto decide; as travas depois dele ficam "skipped" no rastro. Uma
 * trava que lança nunca solta a mensagem: vira veto `gate_error` (falha fechada).
 */
export function evaluateBeforeSend(
  initial: GateContext,
  gates: readonly Gate[] = BEFORE_SEND_GATES,
): BeforeSendResult {
  const ctx = { ...initial }
  const trace: GateTraceEntry[] = []
  let veto: Extract<BeforeSendResult, { status: 'vetoed' }> | null = null
  for (const gate of gates) {
    if (veto !== null) {
      trace.push({ gate: gate.name, verdict: 'skipped' })
      continue
    }
    let verdict: GateVerdict
    try {
      verdict = gate.evaluate(ctx)
    } catch {
      verdict = {
        pass: false,
        code: 'gate_error',
        reason: 'não foi possível conferir esta mensagem agora. Encerre o turno sem enviar.',
      }
    }
    if (verdict.pass) {
      trace.push(
        verdict.skipped === undefined
          ? { gate: gate.name, verdict: 'pass' }
          : { gate: gate.name, verdict: 'skipped', code: verdict.skipped },
      )
      // O texto emendado (apresentação) vale para as travas seguintes e para a fila.
      if (verdict.amendBody !== undefined) ctx.body = verdict.amendBody
      continue
    }
    trace.push({ gate: gate.name, verdict: 'veto', code: verdict.code })
    veto = {
      status: 'vetoed',
      gate: gate.name,
      code: verdict.code,
      message: verdict.reason,
      ...(verdict.nextAllowedAt ? { nextAllowedAt: verdict.nextAllowedAt } : {}),
      ...(verdict.detail ? { detail: verdict.detail } : {}),
      trace,
    }
  }
  return veto ?? { status: 'ok', body: ctx.body, trace }
}
