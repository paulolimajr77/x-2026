// Contrato do turno do agente (2.11a): o que o banco devolve e o que o handler precisa. Só tipos.
import type { TurnSnapshot } from '@/lib/agent/eligibility'
import type { GateTraceEntry } from '@/lib/agent/guards/before-send'
import type { SendGateRaw } from '@/lib/agent/guards/gate-context'
import type { SlotContextRaw } from '@/lib/agenda/slot-context-map'
import type { CallRequest, CallResult } from '@/lib/ai/call'
import type { KnowledgeMode, KnowledgeScope } from '@/lib/knowledge/mode'
import type { ReadSourceResult } from '@/lib/knowledge/read'
import type { SearchKnowledgeResult } from '@/lib/knowledge/search'

export type TurnStatus = 'replied' | 'silent' | 'deferred' | 'ineligible' | 'handoff' | 'failed'

/** Versão publicada de um agente candidato (colunas de public.ai_agent_versions, snake_case). */
export type AgentCandidate = {
  agentId: string
  versionId: string
  priority: number
  /** Números ligados à versão; vazio = agente genérico. */
  channelIds: string[]
  config: {
    display_name: string
    system_prompt: string
    credential_id: string | null
    provider: string | null
    model: string | null
    tool_ids: string[]
    trigger_config: {
      audience?: 'all' | 'patients' | 'unknown'
      origin_channel_ids?: string[]
      exclude_origin_channel_ids?: string[]
      business_hours_only?: boolean
      use_holidays?: boolean
      after_hours?: 'notice' | 'silent'
      after_hours_notice?: string
    }
    max_steps: number
    /** Teto de tokens (entrada + saída) do turno (2.13). */
    token_budget: number
    max_actions: number
    max_reply_chars: number
    cost_budget_micros: number
    history_message_window: number
    history_token_window: number
    reply_cap_count: number
    reply_cap_minutes: number
    reply_cap_pause_minutes: number
    greeting: string | null
    reply_min_interval_ms: number | null
    reply_rest_ms: number
    /** Materiais (2.12e): o turno lê o que a versão publicada diz, não o rascunho aberto. */
    knowledge_scope: KnowledgeScope
    knowledge_source_ids: string[]
    knowledge_mode: KnowledgeMode
    knowledge_threshold: number
    knowledge_required: boolean
  }
}

/** O que public.agent_turn_context(job, limite) devolve. Nunca prontuário (lei 4). */
export type TurnContext = {
  conversationId: string
  channelId: string
  /** Só conteúdo visível, do mais antigo para o mais novo. */
  messages: { from: 'patient' | 'agent' | 'team' | 'automation'; text: string; at: string }[]
  contact: {
    name: string | null
    /** Primeiro nome dos pacientes ligados ao número (2.5); vazio = desconhecido. */
    candidates: string[]
    /** Canal de origem (public.lead_channels) do contato, se houver. */
    originChannelId: string | null
  }
  /** Agente do último turno desta conversa. */
  lastAgentId: string | null
  agents: AgentCandidate[]
  clinic: {
    name: string
    address: string | null
    phone: string | null
    timezone: string
    country: string
    locale: string
  }
  /** Já houve resposta (agente ou equipe) depois da última mensagem do paciente. */
  answered: boolean
  /** Envios do agente nesta conversa nas últimas 24 h, do mais novo para o mais antigo. */
  agentReplies: { text: string; at: string }[]
}

export type ClinicInfo = {
  name: string
  address: string | null
  phone: string | null
  timezone: string
  country: string
  hours: TurnSnapshot['hours']
  holidays: TurnSnapshot['holidays']
  services: { name: string; durationMinutes: number; priceCents: number | null }[]
  currency: string
}

/** Um serviço como a ferramenta o lê (public.agent_services); só valores gravados, em centavos. */
export type AgentService = {
  id: string
  name: string
  description: string | null
  durationMinutes: number
  isGroupClass: boolean
  sellsSingle: boolean
  singlePriceCents: number | null
  packs: { sessions: number; totalCents: number }[]
  plans: { months: number; monthlyPriceCents: number }[]
  /** Quem faz; só id e nome (o preço por profissional deixou de existir na 1.33). */
  professionals: { id: string; name: string }[]
}

export type GroupSession = {
  startsAt: string
  professionalId: string | null
  roomId: string | null
  capacity: number | null
  enrolled: number
}

export type SubjectPatientResult = 'set' | 'not_matched' | 'ambiguous' | 'too_many_attempts'

export type PatientAppointment = {
  startsAt: string
  endsAt: string
  service: string
  professional: string | null
  status: string
  room: string | null
}
export type PatientAppointments =
  | { error: 'not_identified' }
  | {
      patient: { firstName: string | null }
      upcoming: PatientAppointment[]
      recent: PatientAppointment[]
    }
export type PackageBalance =
  | { error: 'not_identified' }
  | {
      packages: {
        service: string
        quantity: number
        remaining: number
        validUntil: string | null
      }[]
    }
export type OpenBalance =
  | { error: 'not_identified' }
  | { totalCents: number; count: number; overdueCount: number; currency: string }

export type QueueReplyResult =
  | { ok: true; messageId: string }
  /** waiting_human/pausa/responsável (a equipe assumiu) ou já há turno novo na fila. */
  | { ok: false; reason: 'human' | 'superseded' }

/** Uma fonte da resposta, como a equipe vê em "Fontes". */
export type Citation = { material: string; text: string; similarity?: number }

/** Conhecimento no turno (2.12e): o worker liga ao banco; a clínica vem sempre da linha do job. */
export type TurnKnowledge = {
  search(args: {
    organizationId: string
    /** Nulo = todos os materiais da clínica. */
    sourceIds: string[] | null
    query: string
    topK: number
    threshold: number
    jobId: number
    agentId: string
  }): Promise<SearchKnowledgeResult>
  read(args: {
    organizationId: string
    sourceId: string
    allowedIds: readonly string[] | null
  }): Promise<ReadSourceResult>
  /** Bloco do índice dos materiais (modo direto); vazio quando não há material pronto. */
  index(
    organizationId: string,
    sourceIds: readonly string[] | null,
    budgetTokens: number,
  ): Promise<string>
}

export type TurnDeps = {
  turnSnapshot(organizationId: string, conversationId: string): Promise<TurnSnapshot | null>
  recordTurnCheck(jobId: number, eligible: boolean, reason: string | null): Promise<void>
  turnContext(jobId: number, limit: number): Promise<TurnContext | null>
  /** `done`: este job já terminou um turno (entrega repetida). */
  turnBegin(
    jobId: number,
    organizationId: string,
    conversationId: string,
    agentId: string | null,
    versionId: string | null,
  ): Promise<'started' | 'done'>
  turnFinish(
    jobId: number,
    row: {
      status: TurnStatus
      outcomeCode: string | null
      steps: number
      toolCalls: { name: string; ok: boolean; code?: string }[]
      sends: { messageId: string; index: number }[]
      costMicros: number | null
      /** De onde veio a resposta (2.12e): material e trecho, sem id interno. */
      citations: Citation[]
    },
  ): Promise<void>
  /** `key` troca a chave de idempotência (padrão: job + índice). */
  queueReply(jobId: number, text: string, index: number, key?: string): Promise<QueueReplyResult>
  requestHandoff(jobId: number, reason: string): Promise<void>
  /** O que as travas leem no instante do envio (2.13); falha lança e o envio é recusado. */
  sendGateContext(jobId: number): Promise<SendGateRaw>
  /** Grava o rastro da tentativa; veto abre a linha "a IA não enviou" no fio. */
  recordGateTrace(
    jobId: number,
    attempt: number,
    chainVersion: number,
    entries: GateTraceEntry[],
    blockedText: string | null,
  ): Promise<void>
  /** Pausa a IA por `minutes`; falso quando já estava pausada (o aviso sai uma vez só). */
  pauseForReplyCap(jobId: number, minutes: number): Promise<boolean>
  /** Avisa os administradores da clínica de um veto que cala a conversa. */
  noticeVeto(
    organizationId: string,
    veto: { kind: 'teto_de_respostas' | 'interlocutor_automatico'; minutes: number },
  ): Promise<void>
  clinicInfo(jobId: number): Promise<ClinicInfo>
  /** Os serviços ativos da clínica do job, com preços (2.11b-A); falha lança. */
  services(jobId: number): Promise<AgentService[]>
  /** A agenda do serviço na janela [from, to] (no máximo 62 dias); nulo = serviço de outra clínica. Falha lança. */
  slotContext(
    jobId: number,
    serviceId: string,
    professionalIds: string[],
    from: Date,
    to: Date,
  ): Promise<SlotContextRaw | null>
  /** Sessões de turma na janela, com a lotação. */
  groupSessions(jobId: number, serviceId: string, from: Date, to: Date): Promise<GroupSession[]>
  /** Fixa o paciente da conversa por nome + nascimento; `turnFailures` = falhas já feitas neste turno. */
  setSubjectPatient(
    jobId: number,
    fullName: string,
    birthDate: string,
    turnFailures: number,
  ): Promise<SubjectPatientResult>
  patientAppointments(jobId: number): Promise<PatientAppointments>
  packageBalance(jobId: number): Promise<PackageBalance>
  openBalance(jobId: number): Promise<OpenBalance>
  /** lib/ai/call.ts › callModel, já com o banco do worker. */
  callModel(request: CallRequest): Promise<CallResult>
  turnKnowledge: TurnKnowledge
  /** O que a clínica ligou ou desligou nas camadas de segurança (2.13). */
  guardrailLayers(jobId: number): Promise<Record<string, boolean>>
  /** Busca por texto no material, para a revisão da resposta; `sourceIds` nulo = todos. */
  knowledgeEvidence(
    jobId: number,
    sourceIds: string[] | null,
    query: string,
  ): Promise<{ material: string; text: string }[]>
  now(): Date
}
