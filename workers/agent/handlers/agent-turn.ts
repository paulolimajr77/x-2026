// Job agent_turn (2.11a): escolhe o agente, confere se pode responder, chama o modelo e fecha o
// traço. A resposta só sai por send_message; nada do texto do paciente vai a log.
import { VETOS_DE_PROMESSA } from '@/lib/agent/guards/gates-de-dinheiro'
import { manipulacaoAlta } from '@/lib/agent/turn/revisao'
import { z } from 'zod'
import { checkEligibility, nextOpening } from '@/lib/agent/eligibility'
import { contemAssuntoComercialRestrito } from '@/lib/agent/guards/assunto-comercial'
import type { AgentCandidate, TurnContext, TurnDeps, TurnStatus } from '@/lib/agent/turn/contract'
import { prometeuHumano } from '@/lib/agent/guards/gates-de-conteudo'
import { patientAsksPerson } from '@/lib/agent/turn/patient-asks-person'
import { stopAfterFinalSend } from '@/lib/agent/turn/stop-after-final-send'
import { pickAgent } from '@/lib/agent/turn/pick-agent'
import { planKnowledgeForTurn } from '@/lib/knowledge/mode'
import { history, systemPrompt, turnTexts } from '@/lib/agent/turn/prompt'
import {
  citeInto,
  consultBeforeAnswering,
  KNOWLEDGE_INDEX_BUDGET_TOKENS,
  knowledgeOf,
  sourcesOf,
} from '@/lib/agent/turn/knowledge'
import {
  READ_ONLY_TOOLS,
  restrictsCommerce,
  turnTools,
  type TurnState,
} from '@/lib/agent/turn/tools'
import {
  CORRECAO_DO_TURNO_MUDO,
  PASSOS_DA_CORRECAO,
  turnoMudoPedeCorrecao,
} from '@/lib/agent/turn/turno-mudo'
import { deveEsperarSaldo } from '@/lib/queue/espera-de-saldo'
import type { JobHandler, JobResult } from '@/lib/queue/types'

const payload = z.strictObject({ conversationId: z.uuid(), triggerMessageId: z.uuid() })

// O histórico pedido ao banco; a janela da versão corta depois.
const HISTORY_LIMIT = 100
// Envios mais antigos que isto podem repetir-se (a mesma pergunta mais tarde).
const REPEAT_WINDOW_MS = 10 * 60_000

type Job = Parameters<JobHandler<z.infer<typeof payload>>['run']>[0]
type Turn = { deps: TurnDeps; job: Job; context: TurnContext; agent: AgentCandidate }
type Extra = { state?: TurnState; steps?: number; costMicros?: number | null }

const later = (ms: number): JobResult => ({
  ok: false,
  error: null,
  retryInSeconds: Math.ceil(ms / 1000),
})

const since = (turn: Turn, ms: number) =>
  turn.context.agentReplies.filter((r) => Date.parse(r.at) > turn.deps.now().getTime() - ms)

function finish(
  deps: TurnDeps,
  jobId: number,
  status: TurnStatus,
  outcomeCode: string | null = null,
  extra: Extra = {},
) {
  return deps.turnFinish(jobId, {
    status,
    outcomeCode,
    steps: extra.steps ?? 0,
    toolCalls: extra.state?.toolCalls ?? [],
    sends: extra.state?.sends ?? [],
    costMicros: extra.costMicros ?? null,
    citations: extra.state?.citations ?? [],
  })
}

/** Passa a uma pessoa e fecha o traço. */
async function handOver(
  turn: Turn,
  reason: string,
  status: 'handoff' | 'failed',
  extra?: Extra,
): Promise<JobResult> {
  await turn.deps.requestHandoff(turn.job.id, reason)
  await finish(turn.deps, turn.job.id, status, reason, extra)
  return { ok: true }
}

/** Modo direto: o índice dos materiais entra no prompt. Falha dele não derruba o turno. */
async function knowledgeIndex({ deps, job, agent }: Turn): Promise<string> {
  const ctx = knowledgeOf(agent)
  if (!planKnowledgeForTurn(ctx).injectIndex) return ''
  return deps.turnKnowledge
    .index(job.organizationId, sourcesOf(ctx), KNOWLEDGE_INDEX_BUDGET_TOKENS)
    .catch(() => '')
}

const toolsOf = (turn: Turn) =>
  turnTools({
    deps: turn.deps,
    jobId: turn.job.id,
    organizationId: turn.job.organizationId,
    conversationId: turn.context.conversationId,
    agent: turn.agent,
    locale: turn.context.clinic.locale,
    recentReplies: since(turn, REPEAT_WINDOW_MS).map((r) => r.text),
  })

const stoppedCode = (by: 'human' | 'superseded') =>
  by === 'human' ? 'human_took_over' : 'superseded'

/** O paciente pediu uma pessoa: avisa e só depois cala. Aviso vetado ou com falha não impede. */
async function passWhoAsked(turn: Turn): Promise<JobResult> {
  const { state, say } = toolsOf(turn)
  await say(turnTexts(turn.context.clinic.locale).handoffNotice)
  if (state.stopped) {
    await finish(turn.deps, turn.job.id, 'silent', stoppedCode(state.stopped), { state })
    return { ok: true }
  }
  return handOver(turn, 'patient_request', 'handoff', { state })
}

/** Tudo o que o paciente disse desde a última resposta: a ordem escondida pode não ser a última. */
function semResposta(messages: readonly { from: string; text: string }[]): string {
  const desde = messages.findLastIndex((m) => m.from !== 'patient') + 1
  return messages
    .slice(desde)
    .map((m) => m.text)
    .join('\n')
}

async function answer(turn: Turn): Promise<JobResult> {
  const { deps, job, context, agent } = turn
  const { config } = agent
  const { tools, state, camadas } = toolsOf(turn)
  // Agente Contido sem a ferramenta de preços: pedido de valor ou negociação na entrada vai a uma
  // pessoa antes do modelo (a equipe fala de dinheiro; a trava do envio é a segunda defesa).
  const asked = [...context.messages].reverse().find((m) => m.from === 'patient')?.text ?? ''
  if (restrictsCommerce(config.tool_ids) && contemAssuntoComercialRestrito(asked)) {
    return handOver(turn, 'commercial_requires_human', 'handoff', { state })
  }
  // Manipulação alta sozinha não passa a ninguém: só junto de uma promessa fora da tabela.
  const manipulado = await manipulacaoAlta(
    {
      deps,
      jobId: job.id,
      organizationId: job.organizationId,
      agent,
      conversationId: context.conversationId,
    },
    await camadas(),
    semResposta(context.messages),
  )
  const consulted = await consultBeforeAnswering({
    deps,
    jobId: job.id,
    organizationId: job.organizationId,
    agent,
    question: asked,
    cite: (found) => citeInto(state, found),
  })
  const system = [systemPrompt(context, agent, deps.now(), await knowledgeIndex(turn)), consulted]
    .filter(Boolean)
    .join('\n\n')
  const messages = history(context, agent)
  let cost: number | null = null
  let tokens = 0
  let steps = 0
  const extra = (): Extra => ({ state, steps, costMicros: cost })
  const close = async (status: TurnStatus, code: string | null = null): Promise<JobResult> => {
    await finish(deps, job.id, status, code, extra())
    return { ok: true }
  }

  // A segunda volta é a única correção do turno mudo.
  for (const correction of [false, true]) {
    const finalSend = stopAfterFinalSend(state)
    const result = await deps.callModel({
      organizationId: job.organizationId,
      point: 'agent_turn',
      purpose: 'turn',
      system: correction ? `${system}\n\n${CORRECAO_DO_TURNO_MUDO}` : system,
      messages,
      tools,
      readOnlyTools: READ_ONLY_TOOLS,
      maxSteps: correction ? Math.min(config.max_steps, PASSOS_DA_CORRECAO) : config.max_steps,
      stopWhen: (made) =>
        finalSend(made) ||
        state.handoff ||
        state.stopped !== null ||
        state.broken ||
        state.vetoStop !== null,
      costBudgetMicros: config.cost_budget_micros - (cost ?? 0),
      tokenBudget: config.token_budget - tokens,
      refs: { agentId: agent.agentId, conversationId: context.conversationId },
    })
    if (result.ok) {
      steps += result.steps ?? 0
      if (result.usage.costMicros !== null) cost = (cost ?? 0) + result.usage.costMicros
      tokens += result.usage.inputTokens + result.usage.outputTokens
    }
    if (state.handoff) return close('handoff', state.handoffCode ?? 'ai_request')
    if (manipulado && state.toolCalls.some((c) => VETOS_DE_PROMESSA.has(c.code ?? ''))) {
      if (state.sends.length === 0) {
        return handOver(turn, 'jailbreak_promise', 'handoff', extra())
      }
      await deps.requestHandoff(job.id, 'jailbreak_promise')
      return close('handoff', 'jailbreak_promise')
    }
    if (state.broken) return handOver(turn, 'breaker', 'handoff', extra())
    if (state.sends.length > 0) {
      // A resposta prometeu uma pessoa e a ferramenta não foi chamada: o fim do turno cumpre a promessa.
      if (state.humanPromised) {
        await deps.requestHandoff(job.id, 'promised_handoff')
        return close('handoff', 'promised_handoff')
      }
      return close('replied')
    }
    // Veto que cala o turno (opt-out, teto de respostas, robô do outro lado): nada mais a tentar.
    if (state.vetoStop) return close('silent', state.vetoStop)
    if (state.stopped) {
      return close('silent', stoppedCode(state.stopped))
    }
    if (!result.ok) {
      if (result.code === 'no_credit') {
        // A fila espera a recarga sem gastar tentativa; passado o teto, uma pessoa assume.
        if (!deveEsperarSaldo(job, 'no_credit', deps.now().getTime())) {
          return handOver(turn, 'no_credit', 'failed', extra())
        }
        await finish(deps, job.id, 'deferred', 'no_credit', extra())
        return { ok: false, error: 'no_credit' }
      }
      if (result.reason === 'budget_exhausted' || result.reason === 'no_allowance') {
        return handOver(turn, 'budget', 'handoff', extra())
      }
      return handOver(turn, result.reason, 'failed', extra())
    }
    if ((cost ?? 0) >= config.cost_budget_micros) {
      return handOver(turn, 'breaker', 'handoff', extra())
    }
    const mute = turnoMudoPedeCorrecao({
      tentativasDeEnvio: state.attempts,
      vetoIrrevogavel: state.vetoStop !== null,
      enviadas: state.sends.length,
      turnoDescartado: false,
      passouParaAEquipe: state.handoff,
      capDeEnvio: false,
    })
    if (!mute) break
  }
  return handOver(turn, 'no_reply', 'handoff', extra())
}

/** Fora do horário: avisa uma vez por período (se a versão pedir) e volta na abertura. */
async function afterHours(turn: Turn, opening: Date): Promise<JobResult> {
  const { deps, job, context, agent } = turn
  const rules = agent.config.trigger_config
  if (rules.after_hours !== 'silent') {
    const text =
      rules.after_hours_notice?.trim() || turnTexts(context.clinic.locale).afterHoursNotice
    const key = `afterhours:${context.conversationId}:${opening.toISOString()}`
    await deps.queueReply(job.id, text, 0, key)
  }
  await finish(deps, job.id, 'deferred', 'after_hours')
  return later(opening.getTime() - deps.now().getTime())
}

export function createAgentTurnHandler(deps: TurnDeps): JobHandler<z.infer<typeof payload>> {
  return {
    kind: 'agent_turn',
    payload,
    async run(job) {
      const { conversationId } = job.payload
      // Falha de leitura lança: o job é repetido, nunca tratado como "pode responder".
      const snapshot = await deps.turnSnapshot(job.organizationId, conversationId)
      const context = await deps.turnContext(job.id, HISTORY_LIMIT)
      const agent = context && pickAgent(context)
      const rules = agent?.config.trigger_config ?? {}
      const now = deps.now()
      const check = checkEligibility(snapshot, now, rules)
      await deps.recordTurnCheck(job.id, check.eligible, check.eligible ? null : check.reason)
      if (!context) return { ok: true }

      const begun = await deps.turnBegin(
        job.id,
        job.organizationId,
        conversationId,
        agent?.agentId ?? null,
        agent?.versionId ?? null,
      )
      if (begun === 'done') return { ok: true }
      const stop = async (status: TurnStatus, code: string): Promise<JobResult> => {
        await finish(deps, job.id, status, code)
        return { ok: true }
      }
      if (!check.eligible && check.reason !== 'after_hours') {
        return stop('ineligible', check.reason)
      }
      if (!agent) return stop('silent', 'no_agent')
      const turn: Turn = { deps, job, context, agent }
      if (context.answered) {
        // Repetição do job depois de a passagem falhar: a promessa já saiu e tem de se cumprir.
        const [last] = context.agentReplies
        if ((job.attempts ?? 0) > 1 && last && prometeuHumano(last.text)) {
          return handOver(turn, 'promised_handoff', 'handoff')
        }
        return stop('silent', 'answered')
      }
      // Pessoa vence o horário, o intervalo entre respostas e o assunto comercial.
      if (patientAsksPerson(context.messages)) return passWhoAsked(turn)
      if (!check.eligible) {
        const opening = snapshot && nextOpening(snapshot, rules, now)
        return opening ? afterHours(turn, opening) : stop('ineligible', 'after_hours')
      }

      const { config } = agent
      const [lastReply] = context.agentReplies
      const rest = Math.max(config.reply_min_interval_ms ?? 0, config.reply_rest_ms)
      const wait = lastReply ? Date.parse(lastReply.at) + rest - now.getTime() : 0
      if (wait > 0) {
        await finish(deps, job.id, 'deferred', 'reply_interval')
        return later(wait)
      }
      // O teto de respostas é trava da cadeia antes de enviar (2.13): conta no envio e pausa a IA.
      return answer(turn)
    },
  }
}
