// Porte de validation.ts do DeskcommCRM, só com o que o editor Simples grava; os demais campos
// da versão ficam nos padrões do banco até a 2.10. As mensagens são chaves de agents.errors.
import { z } from 'zod'
import { AI_PROVIDERS, aiDbErrorKey, isModelId } from '@/lib/ai/catalog'
import { AGENT_PURPOSES } from './tools'

export const PROMPT_MIN = 10
export const PROMPT_MAX = 8000

const name = z.string('invalidName').trim().min(1, 'invalidName').max(120, 'invalidName')

export const agentCreateSchema = z.object({
  name,
  purpose: z.enum(AGENT_PURPOSES, 'generic'),
})

export const agentRenameSchema = name

export const agentDraftSchema = z.object({
  displayName: z.string().trim().min(1, 'invalidDisplayName').max(60, 'invalidDisplayName'),
  systemPrompt: z.string().trim().min(PROMPT_MIN, 'promptSize').max(PROMPT_MAX, 'promptSize'),
  // Nulo = o modelo do uso "Responder o paciente".
  model: z
    .object({
      credentialId: z.uuid('generic'),
      provider: z.enum(AI_PROVIDERS, 'generic'),
      model: z.string().refine(isModelId, 'generic'),
    })
    .nullable(),
  channelIds: z.array(z.uuid('generic')).max(20, 'generic'),
  // Ligar a base de conhecimento na tela = todos os materiais ("all"); "selected" fica como está.
  knowledgeScope: z.enum(['off', 'all', 'selected'], 'generic'),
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
}

/** Erro conhecido do banco; null = inesperado. Nome repetido (23505) é do chamador. */
export const publishErrorKey = (error: { code?: string; message: string }): string | null =>
  PUBLISH_ERRORS[error.message] ?? aiDbErrorKey(error)
