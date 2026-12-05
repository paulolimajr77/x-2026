// Perfis de acesso (doc 12 §30 e §57): validação do formulário e tradução de erro do banco.
// Módulo puro (sem servidor). As mensagens de erro são CHAVES de messages/*.json › roles.errors.*.
import { z } from 'zod'
import { isPermissionKey, type PermissionKey } from '@/lib/permissions/catalog'
import { ROLE_AUDIENCES, type RoleAudience } from '@/lib/team/role-fit'

export const ROLE_NAME_MAX = 80
export const ROLE_DESCRIPTION_MAX = 280

const trimmed = z.string().transform((s) => s.trim())
const grant = z.object({
  key: z.custom<PermissionKey>(isPermissionKey, 'invalidValue'),
  scope: z.enum(['own', 'team']).optional(),
  level: z.string().max(40).optional(),
})

export const roleSchema = z.object({
  name: trimmed.pipe(z.string().min(1, 'nameRequired').max(ROLE_NAME_MAX, 'tooLong')),
  description: trimmed.pipe(z.string().max(ROLE_DESCRIPTION_MAX, 'tooLong')),
  audience: z.enum(ROLE_AUDIENCES, 'invalidValue'),
  grants: z
    .array(grant, 'invalidValue')
    .refine((list) => new Set(list.map((g) => g.key)).size === list.length, 'invalidValue'),
})
export type RoleInput = z.infer<typeof roleSchema>

const text = (fd: FormData, name: string) => {
  const v = fd.get(name)
  return typeof v === 'string' ? v : ''
}

export function parseRoleForm(fd: FormData) {
  let grants: unknown = null
  try {
    grants = JSON.parse(text(fd, 'grants'))
  } catch {
    // JSON quebrado: o zod recusa o null.
  }
  return {
    name: text(fd, 'name'),
    description: text(fd, 'description'),
    audience: text(fd, 'audience'),
    grants,
  }
}

/** "Nome (cópia)", cortando o nome para caber no limite. */
export function copyName(name: string, suffix: string): string {
  const tail = ` ${suffix}`
  return `${name.slice(0, ROLE_NAME_MAX - tail.length).trimEnd()}${tail}`
}

export type RoleFormState = {
  /** Chave de roles.errors.* (erro geral). */
  error: string | null
  /** Nome do campo -> chave de roles.errors.*. */
  fieldErrors: Record<string, string>
  /** Quantas pessoas impedem a mudança de "Para quem é" (audienceInUse). */
  count?: number
}
export const INITIAL_ROLE_STATE: RoleFormState = { error: null, fieldErrors: {} }

const DB_ERRORS: Record<string, string> = {
  forbidden: 'forbidden',
  role_not_found: 'notFound',
  protected_role: 'protectedRole',
  role_name_taken: 'nameTaken',
  role_in_use: 'roleInUse',
  role_audience_in_use: 'audienceInUse',
  role_protected: 'protectedRole',
  restricted_permission: 'restrictedPermission',
  permission_dependency: 'permissionDependency',
  invalid_value: 'invalidValue',
  invalid_grants: 'invalidValue',
  invalid_scope: 'invalidValue',
  invalid_level: 'invalidValue',
}

/** Erro do Postgres/PostgREST -> chave de roles.errors.*; desconhecido vira 'generic'. */
export function mapRoleDbError(error: { message?: string | null }): string {
  return DB_ERRORS[error.message ?? ''] ?? 'generic'
}

export type RoleSummary = {
  role_id: string
  name: string
  description: string | null
  is_protected: boolean
  members: number
  areas_granted: number
  audience: RoleAudience
}
