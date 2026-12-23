// As três ferramentas do turno. A clínica sai da linha do job (deps), nunca de um argumento.
import { tool, type ToolSet } from '@/lib/ai/turn-tool'
import { z } from 'zod'
import { addDaysISO } from '@/lib/agenda/view'
import {
  BEFORE_SEND_CHAIN_VERSION,
  evaluateBeforeSend,
  VETOS_IRREVOGAVEIS,
} from '@/lib/agent/guards/before-send'
import { buildGateContext, sendGateRawSchema } from '@/lib/agent/guards/gate-context'
import { CODIGO_DA_PROMESSA_DE_RETORNO, prometeuHumano } from '@/lib/agent/guards/gates-de-conteudo'
import { aplicarAjustesDeEstilo, type CamadasDaOrg } from '@/lib/agent/guards/camadas-da-org'
import { deveAbrirCasoDoFailsafe } from '@/lib/agent/guards/failsafe-do-caso'
import { effectiveHolidays } from '@/lib/clinic/holidays'
import type { CountryCode } from '@/lib/country'
import { todayIn } from '@/lib/dates'
import { formatMoney, type Currency } from '@/lib/money'
import { semConteudoVisivel } from './conteudo-visivel'
import type { AgentCandidate, Citation, TurnDeps } from './contract'
import { formatarParaWhatsApp } from './formato-whatsapp'
import { citeInto, knowledgeTools } from './knowledge'
import { criarTravaDeDuplicata } from './near-dup'
import { criarRevisaoDaResposta, lerCamadas } from './revisao'
import { agendaTools } from './agenda-tools'
import { restrictsCommerce, showsPrices } from './commerce'
import { readTools } from './read-tools'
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
export const READ_ONLY_TOOLS = [
  'clinic_info',
  'search_knowledge',
  'read_source',
  'list_services',
  'service_prices',
  'find_free_slots',
  'my_appointments',
  'package_balance',
  'open_balance',
]
export { restrictsCommerce }
const HOLIDAY_DAYS = 30
const MAX_SERVICES = 60

export type TurnState = {
  sends: { messageId: string; index: number }[]
  /** Texto e marca de envio final: decide a parada do laço; não vai ao traço. */
  outbound: { text: string; final: boolean }[]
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
  /** Os mesmos trechos sem corte, para o juiz e a trava de preço. */
  evidence: Citation[]
  /** Veto irrevogável da cadeia antes de enviar (opt-out, teto, robô do outro lado): o turno cala. */
  vetoStop: string | null
  /** Motivo da passagem a uma pessoa pedida pelo motor (o mesmo veto duas vezes); nulo = pedida pelo modelo. */
  handoffCode: string | null
  /** Uma resposta enviada prometeu passar a conversa a uma pessoa: o fim do turno cumpre (2.13). */
  humanPromised: boolean
  /** Instantes que as ferramentas de agenda devolveram neste turno: a trava de horário confere o texto contra eles. */
  agendaSeen: { livres: string[]; doContato: string[] }
}

export type Outcome = {
  ok: boolean
  error?: { code: string; message?: string }
  [key: string]: unknown
}
export type Run = (name: string, action: () => Promise<Outcome>) => Promise<Outcome>
const refuse = (code: string) => ({ ok: false, error: { code } })

async function clinicFacts(deps: TurnDeps, jobId: number, agent: AgentCandidate, locale: string) {
  const info = await deps.clinicInfo(jobId)
  const { tool_ids: ids } = agent.config
  const withPrices = showsPrices(ids)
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
  conversationId: string
  agent: AgentCandidate
  locale: string
  /** Textos já enviados há pouco: repetição quase igual é recusada. */
  recentReplies: string[]
}): {
  tools: ToolSet
  state: TurnState
  /** Texto de fábrica do motor pela mesma cadeia de envio, sem o modelo. */
  say: (text: string) => Promise<Outcome>
  camadas: () => Promise<CamadasDaOrg>
} {
  const { deps, jobId, agent } = input
  const state: TurnState = {
    sends: [],
    outbound: [],
    toolCalls: [],
    handoff: false,
    stopped: null,
    broken: false,
    attempts: 0,
    citations: [],
    evidence: [],
    vetoStop: null,
    handoffCode: null,
    humanPromised: false,
    agendaSeen: { livres: [], doContato: [] },
  }
  const vetoCounts: Record<string, number> = {}
  const trava = criarTravaDeDuplicata()
  trava.semear(input.recentReplies)

  // Uma de cada vez: chamadas do mesmo passo rodam em paralelo e trocariam a ordem.
  let chain: Promise<unknown> = Promise.resolve()
  const camadas = lerCamadas(deps, jobId)
  const revisao = criarRevisaoDaResposta(
    {
      deps,
      jobId,
      agent,
      organizationId: input.organizationId,
      conversationId: input.conversationId,
    },
    state.evidence,
  )
  const run = (name: string, action: () => Promise<Outcome>) => {
    const next = chain.then(async () => {
      const result = await action().catch((): Outcome => refuse('tool_failed'))
      revisao.registrarConsulta(name, result)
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

  /** A conversa como a cadeia a leu no último envio (o failsafe do caso precisa dela). */
  let conversation: { direction: 'in' | 'out'; body: string }[] = []

  /** Roda a cadeia antes de enviar sobre o que o banco diz AGORA; qualquer falha recusa o envio. */
  async function runGates(text: string, attempt: number, factory = false) {
    let result: ReturnType<typeof evaluateBeforeSend>
    let semanticPromise: Awaited<ReturnType<typeof revisao.julgar>> = null
    try {
      const raw = sendGateRawSchema.parse(await deps.sendGateContext(jobId))
      const config = {
        replyCapCount: agent.config.reply_cap_count,
        replyCapMinutes: agent.config.reply_cap_minutes,
      }
      // Aviso de fábrica é texto do sistema: o juiz não o lê.
      if (!factory) {
        semanticPromise = await revisao.julgar({
          candidata: text,
          camadas: await camadas(),
          historico: raw.history,
          agora: deps.now(),
          fuso: raw.timezone,
        })
      }
      const turn = {
        semanticPromise,
        toolCalls: state.toolCalls,
        citedTexts: revisao.textos(),
        commercialRestricted: restrictsCommerce(agent.config.tool_ids),
        factoryNotice: factory,
        agenda: {
          consulta: ['find_free_slots', 'my_appointments'].some((id) =>
            agent.config.tool_ids.includes(id),
          ),
          livres: state.agendaSeen.livres,
          doContato: state.agendaSeen.doContato,
        },
      }
      conversation = raw.history.map((h) => ({ direction: h.direction, body: h.text }))
      result = evaluateBeforeSend(
        buildGateContext(raw, { now: deps.now(), body: text, config, turn }),
      )
    } catch {
      return {
        ok: false as const,
        code: 'gate_unavailable',
        message: 'Não foi possível conferir a mensagem agora. Encerre o turno sem enviar.',
      }
    }
    // O rastro nunca decide: falhar ao gravá-lo não solta nem segura a mensagem.
    await deps
      .recordGateTrace(
        jobId,
        attempt,
        BEFORE_SEND_CHAIN_VERSION,
        result.trace,
        result.status === 'vetoed' ? text : null,
      )
      .catch(() => console.warn('rastro das travas não gravado', { jobId }))
    if (result.status === 'ok') {
      // A promessa que o léxico não viu também é cumprida no fim do turno.
      if (semanticPromise?.prometeuRetornoHumano && !semanticPromise.retornoSoDoAssistente) {
        return { ok: true as const, body: result.body, prometeu: true }
      }
      return { ok: true as const, body: result.body }
    }
    return { ok: false as const, code: result.code, message: result.message }
  }

  /** O que cada veto faz além de recusar: calar o turno, pausar a IA, avisar a equipe ou passar a uma pessoa. */
  async function afterVeto(code: string, body: string) {
    if (VETOS_IRREVOGAVEIS.has(code)) {
      state.vetoStop = code
      if (code === 'teto_de_respostas' || code === 'interlocutor_automatico') {
        try {
          if (await deps.pauseForReplyCap(jobId, agent.config.reply_cap_pause_minutes)) {
            await deps.noticeVeto(input.organizationId, {
              kind: code,
              minutes: agent.config.reply_cap_pause_minutes,
            })
          }
        } catch {
          console.warn('pausa pelo veto não concluída', { jobId })
        }
      }
      return
    }
    vetoCounts[code] = (vetoCounts[code] ?? 0) + 1
    // O mesmo veto duas vezes no turno: o modelo não consegue; uma pessoa assume (spec §10.5). A
    // promessa de retorno só abre a passagem se o paciente pediu uma pessoa (failsafe do caso).
    if (
      vetoCounts[code] >= 2 &&
      (code !== CODIGO_DA_PROMESSA_DE_RETORNO ||
        deveAbrirCasoDoFailsafe({
          mensagens: conversation.map((m) => ({
            direction: m.direction === 'in' ? 'inbound' : 'outbound',
            body: m.body,
          })),
          corpo: body,
        }))
    ) {
      await deps.requestHandoff(jobId, `veto:${code}`.slice(0, 200))
      state.handoff = true
      state.handoffCode = `veto_${code}`.slice(0, 60)
    }
  }

  async function send(raw: string, attempt: number, final = false, factory = false) {
    if (state.stopped || state.handoff || state.vetoStop) return refuse('turn_closed')
    if (state.sends.length >= agent.config.max_actions) return refuse('max_actions')
    const candidate = formatarParaWhatsApp(raw)
    if (semConteudoVisivel(candidate)) return refuse('empty_text')
    if (candidate.length > agent.config.max_reply_chars) return refuse('reply_too_long')
    if (!factory && trava.checar(candidate)) return refuse('duplicate_reply')
    const styled = factory ? candidate : aplicarAjustesDeEstilo(candidate, await camadas())
    const gated = await runGates(styled, attempt, factory)
    if (!gated.ok) {
      await afterVeto(gated.code, styled)
      return { ok: false, error: { code: gated.code, message: gated.message } }
    }
    const text = gated.body
    const index = state.sends.length
    const queued = await deps.queueReply(jobId, text, index)
    if (!queued.ok) {
      state.stopped = queued.reason
      return refuse('turn_closed')
    }
    trava.promover(text)
    // O texto do modelo, não o `text` já com a apresentação obrigatória que a cadeia prefixa.
    if (gated.prometeu || prometeuHumano(styled)) state.humanPromised = true
    state.sends.push({ messageId: queued.messageId, index })
    state.outbound.push({ text: styled, final })
    return { ok: true }
  }

  const all: ToolSet = {
    send_message: tool({
      description: 'Envia a resposta ao paciente. É a única forma de falar com ele.',
      inputSchema: z.object({
        text: z.string(),
        final: z
          .boolean()
          .optional()
          .describe(
            'true SÓ se esta é sua última ação neste turno. Se depois dela ainda vai chamar ' +
              'qualquer ferramenta (outra mensagem, passar a uma pessoa), não marque.',
          ),
      }),
      execute: ({ text, final }) => {
        state.attempts += 1
        const attempt = state.attempts
        return run('send_message', () => send(String(text ?? ''), attempt, final === true))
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

  // Serviços e preços sob consulta (2.11b-A).
  Object.assign(all, readTools({ deps, jobId, agent, locale: input.locale, run }))
  // Horários livres e o que é do paciente já identificado (2.11b-A PR B).
  Object.assign(
    all,
    agendaTools({
      deps,
      jobId,
      agent,
      locale: input.locale,
      run,
      onSeen: (seen) => {
        state.agendaSeen.livres.push(...(seen.livres ?? []))
        state.agendaSeen.doContato.push(...(seen.doContato ?? []))
      },
      onHandoff: (code) => {
        state.handoff = true
        state.handoffCode = code
      },
    }),
  )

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
      cite: (found) => citeInto(state, found),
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
  const say = (text: string) => {
    state.attempts += 1
    const attempt = state.attempts
    return run('send_message', () => send(text, attempt, true, true))
  }
  return { tools, state, say, camadas }
}
