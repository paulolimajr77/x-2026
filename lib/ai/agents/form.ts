// O estado único dos editores Simples e Completo (porte de AgentForm.tsx do Deskcomm: os dois leem e
// gravam o mesmo estado, o Simples só esconde campos). Puro: serve ao navegador e ao servidor.
import { mesmoRascunho } from './mesmo-rascunho'
import type { AgentDetail, AgentVersion, VersionSettings } from './read'
import { ALWAYS_ON_TOOLS, defaultToolIds, type AgentPurpose } from './tools'

/** Campo numérico em edição: vazio enquanto a pessoa apaga (o Zod recusa com a mensagem da faixa). */
export type Num = number | ''

/** `VersionSettings` como a tela o mostra: segundos, dólares, texto em linhas. */
export type FormSettings = {
  max_steps: Num
  inbound_debounce_s: Num
  reply_min_interval_s: Num
  typing_indicator: boolean
  split_messages: boolean
  split_max_messages: Num
  reply_rest_s: Num
  audio_transcription_enabled: boolean
  image_vision_enabled: boolean
  handoff_keywords: string
  handoff_sentiment_enabled: boolean
  handoff_legal_enabled: boolean
  handoff_notice: string
  team_pause_minutes: Num
  phone_commands_enabled: boolean
  auto_return_enabled: boolean
  resume_after_return: boolean
  ignored_phone_phrases: string
  send_intake_form: boolean
  send_intake_form_when: 'first_visit' | 'always'
  send_payment_details: boolean
  send_payment_details_when: 'first_visit' | 'always'
  max_actions: Num
  max_reply_chars: Num
  reply_cap_count: Num
  reply_cap_minutes: Num
  reply_cap_pause_minutes: Num
  greeting: string
  cost_usd: string
  history_message_window: Num
  history_token_window: Num
}

export type ModelChoice = { credentialId: string; provider: string; model: string }

export type EditorValues = {
  displayName: string
  systemPrompt: string
  channelIds: string[]
  /** "Usar a base de conhecimento": ligado = o agente lê os materiais da clínica. */
  useKnowledge: boolean
  /** Com a base ligada: todos os materiais prontos ou só os escolhidos (Completo). */
  knowledgeChoice: 'all' | 'selected'
  knowledgeSourceIds: string[]
  /** O código consulta o material antes de a IA responder (2.13). */
  knowledgeRequired: boolean
  model: ModelChoice | null
  toolIds: string[]
  audience: 'all' | 'patients' | 'unknown'
  /** "Por origem": atender todos, só estas origens ou todos menos estas. */
  originRule: 'all' | 'only' | 'except'
  originIds: string[]
  businessHoursOnly: boolean
  useHolidays: boolean
  afterHours: 'notice' | 'silent'
  afterHoursNotice: string
  /** Do agente, não da versão: vale na hora, sem publicar (set_ai_agent_priority). */
  priority: Num
  s: FormSettings
}

/** Os padrões de fábrica das colunas (2.9 e 2.10a): versão ausente começa por eles. */
const DEFAULT_SETTINGS: VersionSettings = {
  max_steps: 10,
  inbound_debounce_ms: null,
  reply_min_interval_ms: null,
  typing_indicator: true,
  split_messages: false,
  split_max_messages: 3,
  reply_rest_ms: 0,
  audio_transcription_enabled: true,
  image_vision_enabled: true,
  handoff_keywords: [],
  handoff_sentiment_enabled: true,
  handoff_legal_enabled: true,
  handoff_notice: null,
  team_pause_minutes: 60,
  phone_commands_enabled: false,
  auto_return_enabled: false,
  resume_after_return: true,
  ignored_phone_phrases: [],
  send_intake_form: true,
  send_intake_form_when: 'first_visit',
  send_payment_details: false,
  send_payment_details_when: 'first_visit',
  max_actions: 10,
  max_reply_chars: 800,
  reply_cap_count: 10,
  reply_cap_minutes: 10,
  reply_cap_pause_minutes: 60,
  greeting: null,
  cost_budget_micros: 500000,
  history_message_window: 20,
  history_token_window: 8000,
}

const seconds = (ms: number | null): Num => (ms === null ? '' : ms / 1000)
const when = (value: string) => (value === 'always' ? 'always' : 'first_visit')

export function formSettings(version: VersionSettings | undefined): FormSettings {
  const v = version ?? DEFAULT_SETTINGS
  return {
    max_steps: v.max_steps,
    inbound_debounce_s: seconds(v.inbound_debounce_ms),
    reply_min_interval_s: seconds(v.reply_min_interval_ms),
    typing_indicator: v.typing_indicator,
    split_messages: v.split_messages,
    split_max_messages: v.split_max_messages,
    reply_rest_s: v.reply_rest_ms / 1000,
    audio_transcription_enabled: v.audio_transcription_enabled,
    image_vision_enabled: v.image_vision_enabled,
    handoff_keywords: v.handoff_keywords.join(', '),
    handoff_sentiment_enabled: v.handoff_sentiment_enabled,
    handoff_legal_enabled: v.handoff_legal_enabled,
    handoff_notice: v.handoff_notice ?? '',
    team_pause_minutes: v.team_pause_minutes,
    phone_commands_enabled: v.phone_commands_enabled,
    auto_return_enabled: v.auto_return_enabled,
    resume_after_return: v.resume_after_return,
    ignored_phone_phrases: v.ignored_phone_phrases.join('\n'),
    send_intake_form: v.send_intake_form,
    send_intake_form_when: when(v.send_intake_form_when),
    send_payment_details: v.send_payment_details,
    send_payment_details_when: when(v.send_payment_details_when),
    max_actions: v.max_actions,
    max_reply_chars: v.max_reply_chars,
    reply_cap_count: v.reply_cap_count,
    reply_cap_minutes: v.reply_cap_minutes,
    reply_cap_pause_minutes: v.reply_cap_pause_minutes,
    greeting: v.greeting ?? '',
    cost_usd: String(v.cost_budget_micros / 1_000_000),
    history_message_window: v.history_message_window,
    history_token_window: v.history_token_window,
  }
}

const strings = (text: string, separator: RegExp) =>
  text
    .split(separator)
    .map((part) => part.trim())
    .filter(Boolean)
const ms = (n: Num): Num => (n === '' ? '' : Math.round(n * 1000))

/** Dólares digitados ("0,50") em micros; ilegível = vazio (o Zod recusa). */
export function microsOf(usd: string): Num {
  const value = Number(usd.trim().replace(',', '.'))
  return usd.trim() === '' || !Number.isFinite(value) ? '' : Math.round(value * 1_000_000)
}

/** O que `save_ai_agent_draft` recebe em `settings` (chaves e unidades do banco). */
export function settingsOf(s: FormSettings) {
  return {
    max_steps: s.max_steps,
    // Vazio = o padrão do motor (o banco guarda nulo).
    inbound_debounce_ms: s.inbound_debounce_s === '' ? null : ms(s.inbound_debounce_s),
    reply_min_interval_ms: s.reply_min_interval_s === '' ? null : ms(s.reply_min_interval_s),
    typing_indicator: s.typing_indicator,
    split_messages: s.split_messages,
    split_max_messages: s.split_max_messages,
    reply_rest_ms: ms(s.reply_rest_s),
    audio_transcription_enabled: s.audio_transcription_enabled,
    image_vision_enabled: s.image_vision_enabled,
    handoff_keywords: strings(s.handoff_keywords, /,/),
    handoff_sentiment_enabled: s.handoff_sentiment_enabled,
    handoff_legal_enabled: s.handoff_legal_enabled,
    handoff_notice: s.handoff_notice,
    team_pause_minutes: s.team_pause_minutes,
    phone_commands_enabled: s.phone_commands_enabled,
    auto_return_enabled: s.auto_return_enabled,
    resume_after_return: s.resume_after_return,
    ignored_phone_phrases: strings(s.ignored_phone_phrases, /\r?\n/),
    send_intake_form: s.send_intake_form,
    send_intake_form_when: s.send_intake_form_when,
    send_payment_details: s.send_payment_details,
    send_payment_details_when: s.send_payment_details_when,
    max_actions: s.max_actions,
    max_reply_chars: s.max_reply_chars,
    reply_cap_count: s.reply_cap_count,
    reply_cap_minutes: s.reply_cap_minutes,
    reply_cap_pause_minutes: s.reply_cap_pause_minutes,
    greeting: s.greeting,
    cost_budget_micros: microsOf(s.cost_usd),
    history_message_window: s.history_message_window,
    history_token_window: s.history_token_window,
  }
}

const list = (value: unknown): string[] => (Array.isArray(value) ? (value as string[]) : [])

export const editorValues = (
  version: AgentVersion | null,
  priority: number = 100,
): EditorValues => {
  const trigger = version?.triggerConfig ?? {}
  const except = list(trigger.exclude_origin_channel_ids)
  const only = list(trigger.origin_channel_ids)
  const scope = version?.knowledgeScope ?? 'off'
  return {
    displayName: version?.displayName ?? '',
    systemPrompt: version?.systemPrompt ?? '',
    channelIds: [...(version?.channelIds ?? [])].sort(),
    useKnowledge: scope !== 'off',
    knowledgeChoice: scope === 'selected' ? 'selected' : 'all',
    knowledgeSourceIds: version?.knowledgeSourceIds ?? [],
    knowledgeRequired: version?.knowledgeRequired ?? true,
    model: version?.model ?? null,
    toolIds: version?.toolIds ?? [],
    audience: (trigger.audience as EditorValues['audience'] | undefined) ?? 'all',
    originRule: except.length > 0 ? 'except' : only.length > 0 ? 'only' : 'all',
    originIds: except.length > 0 ? except : only,
    businessHoursOnly: trigger.business_hours_only === true,
    useHolidays: trigger.use_holidays !== false,
    afterHours: trigger.after_hours === 'silent' ? 'silent' : 'notice',
    afterHoursNotice:
      typeof trigger.after_hours_notice === 'string' ? trigger.after_hours_notice : '',
    priority,
    s: formSettings(version?.settings),
  }
}

/** O que vai para o banco (e para o Zod, antes). Chaves do administrador não passam por aqui. */
export const draftOf = (values: EditorValues) => ({
  displayName: values.displayName,
  systemPrompt: values.systemPrompt,
  model: values.model,
  channelIds: values.channelIds,
  knowledgeScope: values.useKnowledge ? values.knowledgeChoice : ('off' as const),
  knowledgeSourceIds: values.knowledgeSourceIds,
  knowledgeRequired: values.knowledgeRequired,
  // Passar para uma pessoa e responder ao paciente nunca saem.
  toolIds: [...new Set([...values.toolIds, ...ALWAYS_ON_TOOLS])],
  triggerConfig: {
    audience: values.audience,
    business_hours_only: values.businessHoursOnly,
    use_holidays: values.useHolidays,
    after_hours: values.afterHours,
    after_hours_notice: values.afterHoursNotice,
    ...(values.originRule === 'only' ? { origin_channel_ids: values.originIds } : {}),
    ...(values.originRule === 'except' ? { exclude_origin_channel_ids: values.originIds } : {}),
  },
  settings: settingsOf(values.s),
})

export const unsaved = (agent: Pick<AgentDetail, 'base' | 'priority'>, values: EditorValues) =>
  !mesmoRascunho(values, editorValues(agent.base, agent.priority))

/**
 * O agente tem ajuste que o Simples não mostra (porte de temConfiguracaoAvancada do Deskcomm)?
 * Compara com os padrões de fábrica; o Simples avisa e o Completo abre sozinho.
 */
export function hasAdvanced(values: EditorValues, purpose: AgentPurpose): boolean {
  const base = editorValues(null)
  const tools = (ids: string[]) => [...new Set(ids)].sort().join()
  return (
    values.model !== null ||
    values.knowledgeChoice === 'selected' ||
    values.audience !== base.audience ||
    values.originRule !== base.originRule ||
    values.businessHoursOnly !== base.businessHoursOnly ||
    values.useHolidays !== base.useHolidays ||
    values.afterHoursNotice !== base.afterHoursNotice ||
    tools(values.toolIds) !== tools([...defaultToolIds(purpose), ...ALWAYS_ON_TOOLS]) ||
    !mesmoRascunho(values.s, base.s)
  )
}
