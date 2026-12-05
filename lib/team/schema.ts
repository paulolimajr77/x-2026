// Equipe (doc 12 §30/§52): validação do convite e tradução de erro do banco.
// Módulo puro (sem servidor): serve ao servidor, à tela e aos testes. As mensagens de erro
// são CHAVES de messages/*.json › team.errors.*.
import { z } from 'zod'
import { AGENDA_COLOR_KEYS, type AgendaColorKey } from '@/lib/agenda/colors'
import type { RoleAudience } from './role-fit'

export const JOB_TITLE_MAX = 60
export const MESSAGE_MAX = 280
export const COLLABORATOR_TYPES = ['administrative', 'health_professional'] as const
export type CollaboratorType = (typeof COLLABORATOR_TYPES)[number]

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Mesma regra simples do envio de e-mail (sem espaço nem quebra de linha).
const EMAIL = /^[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+$/

const trimmed = (max: number, code: string) =>
  z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(max, code))

export const inviteSchema = z.object({
  email: z
    .string()
    .transform((s) => s.trim().toLowerCase())
    .pipe(z.string().max(320, 'invalidEmail').regex(EMAIL, 'invalidEmail')),
  jobTitle: trimmed(JOB_TITLE_MAX, 'tooLong').transform((s) => (s === '' ? null : s)),
  roleId: z.string().regex(UUID, 'invalidRole'),
  collaboratorType: z.enum(COLLABORATOR_TYPES, 'invalidValue'),
  message: trimmed(MESSAGE_MAX, 'tooLong').transform((s) => (s === '' ? null : s)),
})
export type InviteInput = z.infer<typeof inviteSchema>

export const memberEditSchema = z.object({
  jobTitle: inviteSchema.shape.jobTitle,
  roleId: inviteSchema.shape.roleId,
  collaboratorType: inviteSchema.shape.collaboratorType,
})

export const COUNCIL_MAX = 40
export const COUNCIL_NUMBER_MAX = 30
export const SPECIALTY_MAX = 60

const optional = (max: number) => trimmed(max, 'tooLong').transform((s) => (s === '' ? null : s))

/** Dados profissionais na edição da equipe. Cor vazia = não mexe. */
export const professionalInfoSchema = z.object({
  council: optional(COUNCIL_MAX),
  councilNumber: optional(COUNCIL_NUMBER_MAX),
  specialty: optional(SPECIALTY_MAX),
  agendaColor: z
    .union([z.literal(''), z.enum(AGENDA_COLOR_KEYS)], 'invalidValue')
    .transform((v) => (v === '' ? null : v)),
})

export type TeamFormState = {
  status: 'idle' | 'sent' | 'saved' | 'error'
  /** Chave de team.errors.* (erro geral). */
  error: string | null
  /** Nome do campo -> chave de team.errors.*. */
  fieldErrors: Record<string, string>
}
export const INITIAL_TEAM_STATE: TeamFormState = { status: 'idle', error: null, fieldErrors: {} }

const DB_ERRORS: Record<string, string> = {
  user_limit_reached: 'userLimitReached',
  already_member: 'alreadyMember',
  invalid_role: 'invalidRole',
  role_audience_mismatch: 'roleAudienceMismatch',
  role_exceeds_own: 'roleExceedsOwn',
  cannot_deactivate_self: 'cannotDeactivateSelf',
  cannot_edit_own_access: 'cannotEditOwnAccess',
  last_admin: 'lastAdmin',
  rate_limited: 'rateLimited',
  user_not_found: 'inviteFailed',
  forbidden: 'forbidden',
  not_found: 'notFound',
  not_invited: 'notInvited',
  invalid_email: 'invalidEmail',
  invalid_value: 'invalidValue',
}

/** Erro do Postgres/PostgREST -> chave de team.errors.*; desconhecido vira 'generic'. */
export function mapTeamDbError(error: { message?: string | null }): string {
  return DB_ERRORS[error.message ?? ''] ?? 'generic'
}

/** Conta nova: link de convite (define a senha). Conta com senha: link de entrada. */
export function inviteLinkType(kind: 'new_user' | 'existing_user'): 'invite' | 'magiclink' {
  return kind === 'new_user' ? 'invite' : 'magiclink'
}

export function usagePercent(used: number, max: number): number {
  if (max <= 0) return 0
  return Math.min(100, Math.round((used / max) * 100))
}

export type TeamMember = {
  membership_id: string
  user_id: string
  email: string
  full_name: string | null
  job_title: string | null
  role_id: string | null
  role_name: string | null
  collaborator_type: CollaboratorType
  status: 'active' | 'invited' | 'inactive'
  invited_at: string | null
}
/** O que a tela junta de public.memberships (mesma clínica) à linha de team_list. */
export type TeamMemberInfo = {
  council: string | null
  council_number: string | null
  specialty: string | null
  agenda_color: AgendaColorKey
}
export type TeamRow = TeamMember & TeamMemberInfo
export type TeamRole = { id: string; name: string; isProtected: boolean; audience: RoleAudience }
