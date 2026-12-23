// Turno do agente (2.11a): contexto, dependências falsas e um modelo que segue um roteiro.
import { vi } from 'vitest'
import type { TurnSnapshot } from '@/lib/agent/eligibility'
import type { SendGateRaw } from '@/lib/agent/guards/gate-context'
import type {
  AgentCandidate,
  AgentService,
  GroupSession,
  OpenBalance,
  PackageBalance,
  PatientAppointments,
  SubjectPatientResult,
  TurnContext,
  TurnDeps,
} from '@/lib/agent/turn/contract'
import type { SlotContextRaw } from '@/lib/agenda/slot-context-map'
import type { CallRequest, CallResult } from '@/lib/ai/call'
import type { ReadSourceResult } from '@/lib/knowledge/read'
import type { SearchKnowledgeResult } from '@/lib/knowledge/search'
import { createAgentTurnHandler } from '@/workers/agent/handlers/agent-turn'

export const JOB_ID = 7
export const ORG = 'org-a'
export const CONV = 'a0000000-0000-4000-8000-000000000001'
export const SOURCE_A = 'b0000000-0000-4000-8000-00000000000a'
export const SOURCE_B = 'b0000000-0000-4000-8000-00000000000b'
export const MSG = 'a0000000-0000-4000-8000-000000000002'
// Segunda-feira, 10:00 em Lisboa (UTC no inverno).
export const NOW = new Date('2026-12-14T10:00:00Z')
export const NIGHT = new Date('2026-12-14T20:00:00Z')
export const ago = (seconds: number, from = NOW) =>
  new Date(from.getTime() - seconds * 1000).toISOString()

export const SNAPSHOT: TurnSnapshot = {
  orgStatus: 'active',
  aiModule: true,
  channelStatus: 'connected',
  onlyHuman: false,
  optedOut: false,
  internal: false,
  aiPausedUntil: null,
  aiPausedIndefinitely: false,
  handoffAt: null,
  assignedUserId: null,
  timezone: 'Europe/Lisbon',
  country: 'PT',
  hours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    is_open: weekday <= 5,
    opens_at: weekday <= 5 ? '08:00:00' : null,
    closes_at: weekday <= 5 ? '18:00:00' : null,
  })),
  holidays: [],
  skipHolidays: false,
}

type Config = AgentCandidate['config']

export function agent(
  id: string,
  over: Partial<Omit<AgentCandidate, 'config'>> & { config?: Partial<Config> } = {},
): AgentCandidate {
  return {
    agentId: id,
    versionId: `${id}-v1`,
    priority: 0,
    channelIds: [],
    ...over,
    config: {
      display_name: 'Ana',
      system_prompt: 'Atende a recepção com cordialidade.',
      credential_id: null,
      provider: null,
      model: null,
      tool_ids: ['send_message', 'clinic_info', 'handoff_to_human'],
      trigger_config: {},
      max_steps: 10,
      token_budget: 100_000,
      max_actions: 5,
      max_reply_chars: 1000,
      cost_budget_micros: 500_000,
      history_message_window: 20,
      history_token_window: 8000,
      reply_cap_count: 10,
      reply_cap_minutes: 10,
      reply_cap_pause_minutes: 60,
      greeting: null,
      reply_min_interval_ms: null,
      reply_rest_ms: 0,
      knowledge_scope: 'off',
      knowledge_source_ids: [],
      knowledge_mode: 'search',
      knowledge_threshold: 0.4,
      knowledge_required: false,
      ...over.config,
    },
  }
}

/** O que o banco devolve no instante do envio: contato livre, conversa humana normal, 1.ª mensagem já feita. */
export const GATE_RAW: SendGateRaw = {
  stop: { optedOut: false, reason: null },
  protection: {},
  lastInboundAt: ago(10),
  agentReplies: [],
  recentMessages: [{ from: 'patient', text: 'Qual é o horário?', at: ago(10) }],
  channelTexts: [],
  disclosure: { text: 'Olá! Sou o assistente virtual da clínica.', isFirstOutbound: false },
  timezone: 'Europe/Lisbon',
  currency: 'EUR',
  promise: null,
  catalogCents: [],
  history: [],
  contactName: null,
}

export const CONTEXT: TurnContext = {
  conversationId: CONV,
  channelId: 'ch-1',
  messages: [{ from: 'patient', text: 'Qual é o horário?', at: ago(10) }],
  contact: { name: 'Rui', candidates: [], originChannelId: null },
  lastAgentId: null,
  agents: [agent('ag-1')],
  clinic: {
    name: 'Clínica Aurora',
    address: 'Rua das Flores 12',
    phone: null,
    timezone: 'Europe/Lisbon',
    country: 'PT',
    locale: 'pt-PT',
  },
  answered: false,
  agentReplies: [],
}

/** Chama a ferramenta como o AI SDK chamaria; o erro lançado vira o retorno. */
export type Use = (name: string, args?: Record<string, unknown>) => Promise<unknown>
export type Script = (use: Use, request: CallRequest) => Promise<unknown>

export const say =
  (...texts: string[]): Script =>
  async (use) => {
    for (const text of texts) await use('send_message', { text })
  }

/** O retorno de uma ferramenta recusada: exceção, `{ ok: false }` ou `{ error }`. */
export const refused = (result: unknown) =>
  result instanceof Error ||
  (typeof result === 'object' &&
    result !== null &&
    (('ok' in result && result.ok === false) || ('error' in result && Boolean(result.error))))

export const ANSWER: CallResult = {
  ok: true,
  text: '',
  source: 'own',
  usage: { inputTokens: 10, outputTokens: 5, cachedTokens: 0, costMicros: 100 },
  fellBackFrom: [],
}

export type Setup = {
  snapshot?: Partial<TurnSnapshot>
  context?: Partial<TurnContext>
  /** Um roteiro por chamada ao modelo; o último se repete. */
  scripts?: Script[]
  result?: CallResult
  now?: Date
  /** Respostas da busca, da leitura e do índice (2.12e). */
  search?: SearchKnowledgeResult | Error
  read?: ReadSourceResult | Error
  index?: string
  /** O que o banco diz no instante do envio (2.13); o padrão é a conversa normal. */
  gate?: Partial<SendGateRaw>
  /** Os serviços que a ferramenta lê (2.11b-A); erro = o banco falhou. */
  services?: AgentService[] | Error
  /** A agenda, a turma, a identificação e as leituras do paciente (2.11b-A, PR B); erro = o banco falhou. */
  slotContext?: SlotContextRaw | null | Error
  groupSessions?: GroupSession[] | Error
  /** Um resultado por chamada; o último se repete. */
  subject?: SubjectPatientResult[]
  appointments?: PatientAppointments | Error
  packages?: PackageBalance | Error
  balance?: OpenBalance | Error
}

export function setup(over: Setup = {}) {
  const scripts = over.scripts ?? [say('Abrimos às 8h.')]
  const results: unknown[] = []
  let calls = 0
  let sent = 0
  let subjectCalls = 0
  const deps = {
    turnSnapshot: vi.fn<TurnDeps['turnSnapshot']>(async () => ({
      ...SNAPSHOT,
      ...over.snapshot,
    })),
    recordTurnCheck: vi.fn<TurnDeps['recordTurnCheck']>(async () => {}),
    turnContext: vi.fn<TurnDeps['turnContext']>(async () => ({ ...CONTEXT, ...over.context })),
    turnBegin: vi.fn<TurnDeps['turnBegin']>(async () => 'started'),
    turnFinish: vi.fn<TurnDeps['turnFinish']>(async () => {}),
    queueReply: vi.fn<TurnDeps['queueReply']>(async () => ({
      ok: true,
      messageId: `m${++sent}`,
    })),
    requestHandoff: vi.fn<TurnDeps['requestHandoff']>(async () => {}),
    sendGateContext: vi.fn<TurnDeps['sendGateContext']>(async () => ({
      ...GATE_RAW,
      ...over.gate,
    })),
    recordGateTrace: vi.fn<TurnDeps['recordGateTrace']>(async () => {}),
    pauseForReplyCap: vi.fn<TurnDeps['pauseForReplyCap']>(async () => true),
    noticeVeto: vi.fn<TurnDeps['noticeVeto']>(async () => {}),
    clinicInfo: vi.fn<TurnDeps['clinicInfo']>(async () => ({
      name: 'Clínica Aurora',
      address: 'Rua das Flores 12',
      phone: null,
      timezone: 'Europe/Lisbon',
      country: 'PT',
      hours: SNAPSHOT.hours,
      holidays: [],
      services: [{ name: 'Fisioterapia', durationMinutes: 50, priceCents: 4000 }],
      currency: 'EUR',
    })),
    services: vi.fn<TurnDeps['services']>(async () => {
      if (over.services instanceof Error) throw over.services
      return over.services ?? []
    }),
    slotContext: vi.fn<TurnDeps['slotContext']>(async () => {
      if (over.slotContext instanceof Error) throw over.slotContext
      return over.slotContext === undefined ? null : over.slotContext
    }),
    groupSessions: vi.fn<TurnDeps['groupSessions']>(async () => {
      if (over.groupSessions instanceof Error) throw over.groupSessions
      return over.groupSessions ?? []
    }),
    setSubjectPatient: vi.fn<TurnDeps['setSubjectPatient']>(async () => {
      const list = over.subject ?? ['set']
      return list[Math.min(subjectCalls++, list.length - 1)]
    }),
    patientAppointments: vi.fn<TurnDeps['patientAppointments']>(async () => {
      if (over.appointments instanceof Error) throw over.appointments
      return over.appointments ?? { error: 'not_identified' }
    }),
    packageBalance: vi.fn<TurnDeps['packageBalance']>(async () => {
      if (over.packages instanceof Error) throw over.packages
      return over.packages ?? { error: 'not_identified' }
    }),
    openBalance: vi.fn<TurnDeps['openBalance']>(async () => {
      if (over.balance instanceof Error) throw over.balance
      return over.balance ?? { error: 'not_identified' }
    }),
    callModel: vi.fn<TurnDeps['callModel']>(async (request) => {
      const script = scripts[Math.min(calls++, scripts.length - 1)]
      const use: Use = async (name, args = {}) => {
        const execute = request.tools?.[name]?.execute
        if (!execute) throw new Error(`ferramenta ausente: ${name}`)
        let result: unknown
        try {
          result = await execute(args as never, { toolCallId: `c${results.length}` } as never)
        } catch (error) {
          result = error
        }
        results.push(result)
        return result
      }
      await script?.(use, request)
      return over.result ?? ANSWER
    }),
    guardrailLayers: vi.fn<TurnDeps['guardrailLayers']>(async () => ({ jailbreak: false })),
    knowledgeEvidence: vi.fn<TurnDeps['knowledgeEvidence']>(async () => []),
    turnKnowledge: {
      search: vi.fn<TurnDeps['turnKnowledge']['search']>(async () => {
        if (over.search instanceof Error) throw over.search
        return over.search ?? { ok: true, results: [] }
      }),
      read: vi.fn<TurnDeps['turnKnowledge']['read']>(async () => {
        if (over.read instanceof Error) throw over.read
        return (
          over.read ?? {
            ok: true,
            sourceId: SOURCE_A,
            name: 'Tabela',
            content: 'Consulta: 60 euros.',
            truncated: false,
            note: null,
          }
        )
      }),
      index: vi.fn<TurnDeps['turnKnowledge']['index']>(async () => over.index ?? ''),
    },
    now: () => over.now ?? NOW,
  } satisfies TurnDeps
  const handler = createAgentTurnHandler(deps)
  const run = () =>
    handler.run({
      id: JOB_ID,
      organizationId: ORG,
      payload: { conversationId: CONV, triggerMessageId: MSG },
      attempts: 1,
      createdAt: ago(10, over.now),
    })
  const finished = () => deps.turnFinish.mock.calls.at(-1)?.[1]
  const request = () => {
    const first = deps.callModel.mock.calls[0]?.[0]
    if (!first) throw new Error('o modelo não foi chamado')
    return first
  }
  return { deps, handler, run, finished, request, results }
}
