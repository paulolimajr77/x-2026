// Porte de validation.ts e guardrails-schema.ts do DeskcommCRM. Os esquemas do editor Completo
// (agentSettingsSchema, triggerConfigSchema) usam as faixas do desenho aprovado, que podem ser mais
// estreitas que as do banco (o banco guarda o que a 2.9 já aceitava). As mensagens são chaves de
// agents.errors.
import { z } from 'zod'
import { AI_PROVIDERS, aiDbErrorKey, isModelId } from '@/lib/ai/catalog'
import { AGENT_PURPOSES, AGENT_TOOL_IDS } from './tools'

export const PROMPT_MIN = 10
export const PROMPT_MAX = 8000

const name = z.string('invalidName').trim().min(1, 'invalidName').max(120, 'invalidName')

export const agentCreateSchema = z.object({
  name,
  purpose: z.enum(AGENT_PURPOSES, 'generic'),
})

export const agentRenameSchema = name

// "Quando entra em ação": mesma forma de app.ai_trigger_config_valid. ignore_groups e ignore_self
// ficam sempre ligados (não existem aqui); {} = todos, 24 h.
export const triggerConfigSchema = z.strictObject({
  audience: z.enum(['all', 'patients', 'unknown'], 'invalidTriggerConfig').optional(),
  origin_channel_ids: z
    .array(z.uuid('invalidTriggerConfig'))
    .max(50, 'invalidTriggerConfig')
    .optional(),
  // "Não atender" estas origens; a exclusão vence (pickAgent, 2.11a).
  exclude_origin_channel_ids: z
    .array(z.uuid('invalidTriggerConfig'))
    .max(50, 'invalidTriggerConfig')
    .optional(),
  business_hours_only: z.boolean('invalidTriggerConfig').optional(),
  use_holidays: z.boolean('invalidTriggerConfig').optional(),
  after_hours: z.enum(['notice', 'silent'], 'invalidTriggerConfig').optional(),
  after_hours_notice: z.string('invalidTriggerConfig').max(500, 'noticeTooLong').optional(),
})

const range = (lo: number, hi: number) =>
  z.int('invalidRange').min(lo, 'invalidRange').max(hi, 'invalidRange')
const blankToNull = (max: number, tooLong: string) =>
  z
    .string('generic')
    .trim()
    .max(max, tooLong)
    .transform((text) => (text === '' ? null : text))
const sendWhen = z.enum(['first_visit', 'always'], 'generic')

// Campos novos da versão (2.10a) e os da 2.9 que o desenho estreita. Todos opcionais: ausente = não
// mexe. As chaves do administrador NÃO estão aqui (só set_agent_clinic_key as muda); o objeto é estrito.
export const agentSettingsSchema = z
  .strictObject({
    max_steps: range(2, 12),
    inbound_debounce_ms: range(3000, 30000).nullable(),
    reply_min_interval_ms: range(0, 600000).nullable(),
    typing_indicator: z.boolean('generic'),
    split_max_messages: range(1, 5),
    reply_rest_ms: range(0, 600000),
    audio_transcription_enabled: z.boolean('generic'),
    handoff_sentiment_enabled: z.boolean('generic'),
    handoff_notice: blankToNull(500, 'noticeTooLong'),
    team_pause_minutes: range(5, 1440),
    phone_commands_enabled: z.boolean('generic'),
    auto_return_enabled: z.boolean('generic'),
    resume_after_return: z.boolean('generic'),
    ignored_phone_phrases: z
      .array(z.string('phrasesInvalid').trim().min(1, 'phrasesInvalid').max(100, 'phrasesInvalid'))
      .max(20, 'phrasesInvalid'),
    send_intake_form: z.boolean('generic'),
    send_intake_form_when: sendWhen,
    send_payment_details: z.boolean('generic'),
    send_payment_details_when: sendWhen,
    max_actions: range(1, 25),
    max_reply_chars: range(200, 2000),
    reply_cap_count: range(3, 50),
    reply_cap_minutes: range(1, 1440),
    reply_cap_pause_minutes: range(5, 1440),
    greeting: blankToNull(300, 'greetingTooLong'),
    cost_budget_micros: range(1, 100_000_000),
    history_message_window: range(0, 200),
    history_token_window: range(0, 50000),
    handoff_keywords: z
      .array(
        z.string('keywordsInvalid').trim().min(1, 'keywordsInvalid').max(60, 'keywordsInvalid'),
      )
      .max(20, 'keywordsInvalid'),
    split_messages: z.boolean('generic'),
    image_vision_enabled: z.boolean('generic'),
    handoff_legal_enabled: z.boolean('generic'),
  })
  .partial()

export const agentDraftSchema = z.object({
  displayName: z.string().trim().min(1, 'invalidDisplayName').max(60, 'invalidDisplayName'),
  systemPrompt: z.string().trim().min(PROMPT_MIN, 'promptSize').max(PROMPT_MAX, 'promptSize'),
  // Nulo = o modelo do uso "Responder o paciente".
  model: z
    .object({
      credentialId: z.uuid('generic'),
      provider: z.enum(AI_PROVIDERS, 'generic'),
      model: z.string().refine(isModelId, 'modelRequired'),
    })
    .nullable(),
  channelIds: z.array(z.uuid('generic')).max(20, 'generic'),
  // Ligar a base de conhecimento na tela = todos os materiais ("all"); "selected" é a escolha do Completo.
  knowledgeScope: z.enum(['off', 'all', 'selected'], 'generic'),
  knowledgeSourceIds: z.array(z.uuid('generic')).max(100, 'generic'),
  knowledgeRequired: z.boolean('generic'),
  toolIds: z.array(z.enum(AGENT_TOOL_IDS, 'generic')).max(40, 'generic'),
  triggerConfig: triggerConfigSchema,
  settings: agentSettingsSchema,
})

export const publishNoteSchema = z.string().trim().max(200, 'noteTooLong')

// Códigos que as funções do banco levantam (PublishErrorCode do Deskcomm) → chave de tela.
const PUBLISH_ERRORS: Record<string, string> = {
  agent_not_found: 'agentNotFound',
  agent_archived: 'agentArchived',
  version_not_found: 'versionNotFound',
  version_invalid_state: 'versionInvalidState',
  version_immutable: 'versionInvalidState',
  version_changed: 'versionChanged',
  credential_missing: 'credentialMissing',
  credential_not_found: 'credentialNotFound',
  credential_inactive: 'credentialDisabled',
  credential_not_validated: 'credentialNotValidated',
  credential_provider_mismatch: 'credentialProviderMismatch',
  channel_session_not_found: 'channelMissing',
  channel_session_offline: 'channelOffline',
  model_not_found: 'modelNotFound',
  invalid_trigger_config: 'invalidTriggerConfig',
  admin_key_forbidden: 'adminKeyForbidden',
  invalid_key: 'invalidKey',
  invalid_priority: 'invalidPriority',
}

/** Erro conhecido do banco; null = inesperado. Nome repetido (23505) é do chamador. */
export const publishErrorKey = (error: { code?: string; message: string }): string | null =>
  PUBLISH_ERRORS[error.message] ?? aiDbErrorKey(error)
