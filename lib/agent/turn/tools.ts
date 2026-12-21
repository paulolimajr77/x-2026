// As três ferramentas do turno. A clínica sai da linha do job (deps), nunca de um argumento.
import { tool, type ToolSet } from '@/lib/ai/turn-tool'
import { z } from 'zod'
import { addDaysISO } from '@/lib/agenda/view'
import { levelOfTools } from '@/lib/ai/agents/tools'
import { effectiveHolidays } from '@/lib/clinic/holidays'
import type { CountryCode } from '@/lib/country'
import { todayIn } from '@/lib/dates'
import { formatMoney, type Currency } from '@/lib/money'
import { semConteudoVisivel } from './conteudo-visivel'
import type { AgentCandidate, Citation, TurnDeps } from './contract'
import { formatarParaWhatsApp } from './formato-whatsapp'
import { addCitations, knowledgeTools } from './knowledge'
import { criarTravaDeDuplicata } from './near-dup'
import { wrapToolsWithBreaker } from './tool-breaker'

const BREAKER = {
  exactFailureWarn: 2,
  exactFailureBlock: 3,
  sameToolFailureWarn: 2,
  sameToolFailureHalt: 3,
  noProgressWarn: 2,
  noProgressBlock: 3,
}
/** Só leem: o medidor e o disjuntor as tratam como consulta (lista explícita, nunca heurística). */
export const READ_ONLY_TOOLS = ['clinic_info', 'search_knowledge', 'read_source']
const HOLIDAY_DAYS = 30
const MAX_SERVICES = 60

export type TurnState = {
  sends: { messageId: string; index: number }[]
  toolCalls: { name: string; ok: boolean; code?: string }[]
  handoff: boolean
  /** A equipe assumiu ou o paciente escreveu de novo: nada mais sai. */
  stopped: 'human' | 'superseded' | null
  /** Ferramenta desligada por falhar repetidamente. */
  broken: boolean
  /** `send_message` chamados, recusados inclusive. */
  attempts: number
  /** O que a busca e a leitura de materiais devolveram ao modelo neste turno. */
  citations: Citation[]
}

export type Outcome = { ok: boolean; error?: { code: string }; [key: string]: unknown }
export type Run = (name: string, action: () => Promise<Outcome>) => Promise<Outcome>
const refuse = (code: string) => ({ ok: false, error: { code } })

async function clinicFacts(deps: TurnDeps, jobId: number, agent: AgentCandidate, locale: string) {
  const info = await deps.clinicInfo(jobId)
  const { tool_ids: ids } = agent.config
  const withPrices = ids.includes('service_prices') || levelOfTools(ids) !== 'contained'
  const today = todayIn(info.timezone, deps.now())
  const until = addDaysISO(today, HOLIDAY_DAYS)
  const year = Number(today.slice(0, 4))
  return {
    ok: true,
    name: info.name,
    address: info.address,
    phone: info.phone,
    hours: info.hours,
    holidays: [year, year + 1]
      .flatMap((y) => effectiveHolidays(info.country as CountryCode, y, info.holidays))
      .filter((h) => h.date >= today && h.date <= until),
    services: info.services.slice(0, MAX_SERVICES).map((s) => ({
      name: s.name,
      durationMinutes: s.durationMinutes,
      ...(withPrices && s.priceCents !== null
        ? {
            price: formatMoney(
              s.priceCents,
              info.currency as Currency,
              locale === 'pt-PT' ? 'pt-PT' : 'pt-BR',
            ),
          }
        : {}),
    })),
  }
}

export function turnTools(input: {
  deps: TurnDeps
  jobId: number
  organizationId: string
  agent: AgentCandidate
  locale: string
  /** Textos já enviados há pouco: repetição quase igual é recusada. */
  recentReplies: string[]
}): { tools: ToolSet; state: TurnState } {
  const { deps, jobId, agent } = input
  const state: TurnState = {
    sends: [],
    toolCalls: [],
    handoff: false,
    stopped: null,
    broken: false,
    attempts: 0,
    citations: [],
  }
  const trava = criarTravaDeDuplicata()
  trava.semear(input.recentReplies)

  // Uma de cada vez: chamadas do mesmo passo rodam em paralelo e trocariam a ordem.
  let chain: Promise<unknown> = Promise.resolve()
  const run = (name: string, action: () => Promise<Outcome>) => {
    const next = chain.then(async () => {
      const result = await action().catch((): Outcome => refuse('tool_failed'))
      state.toolCalls.push({
        name,
        ok: result.ok,
        ...(result.error ? { code: result.error.code } : {}),
      })
      return result
    })
    chain = next
    return next
  }

  async function send(raw: string) {
    if (state.stopped || state.handoff) return refuse('turn_closed')
    if (state.sends.length >= agent.config.max_actions) return refuse('max_actions')
    const text = formatarParaWhatsApp(raw)
    if (semConteudoVisivel(text)) return refuse('empty_text')
    if (text.length > agent.config.max_reply_chars) return refuse('reply_too_long')
    if (trava.checar(text)) return refuse('duplicate_reply')
    const index = state.sends.length
    const queued = await deps.queueReply(jobId, text, index)
    if (!queued.ok) {
      state.stopped = queued.reason
      return refuse('turn_closed')
    }
    trava.promover(text)
    state.sends.push({ messageId: queued.messageId, index })
    return { ok: true }
  }

  const all: ToolSet = {
    send_message: tool({
      description: 'Envia a resposta ao paciente. É a única forma de falar com ele.',
      inputSchema: z.object({ text: z.string() }),
      execute: ({ text }) => {
        state.attempts += 1
        return run('send_message', () => send(String(text ?? '')))
      },
    }),
    handoff_to_human: tool({
      description:
        'Passa a conversa a uma pessoa da equipe. Para avisar o paciente, chame send_message antes.',
      inputSchema: z.object({ reason: z.string() }),
      execute: ({ reason }) =>
        run('handoff_to_human', async () => {
          await deps.requestHandoff(jobId, String(reason || 'ai_request').slice(0, 200))
          state.handoff = true
          return { ok: true }
        }),
    }),
  }
  if (agent.config.tool_ids.includes('clinic_info')) {
    all.clinic_info = tool({
      description: 'Endereço, telefone, horários, feriados próximos e serviços da clínica.',
      inputSchema: z.object({}),
      execute: () => run('clinic_info', () => clinicFacts(deps, jobId, agent, input.locale)),
    })
  }

  // Conhecimento (2.12e): a mesma decisão do turno monta as ferramentas e o índice do prompt.
  Object.assign(
    all,
    knowledgeTools({
      deps,
      jobId,
      organizationId: input.organizationId,
      agent,
      locale: input.locale,
      run,
      cite: (found) => addCitations(state.citations, found),
    }).tools,
  )

  const tools = wrapToolsWithBreaker(all, {
    thresholds: BREAKER,
    readOnlyTools: READ_ONLY_TOOLS,
    log: { warn: (message, fields) => console.warn(message, fields) },
    logFields: { jobId },
    onHalt: () => {
      state.broken = true
    },
  })
  return { tools, state }
}
