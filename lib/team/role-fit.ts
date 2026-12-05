// "Para quem é" um perfil de acesso: o que a tela filtra. O banco confere de novo
// (app.role_fits e o gatilho de memberships). Módulo puro.
import type { CollaboratorType } from './schema'

export const ROLE_AUDIENCES = ['administrative', 'health_professional', 'both'] as const
export type RoleAudience = (typeof ROLE_AUDIENCES)[number]

/** A tela limpa o perfil escolhido quando o tipo muda e ele deixa de servir. */
export function keepRoleOnTypeChange(roleAudience: RoleAudience, newType: CollaboratorType) {
  return roleAudience === 'both' || roleAudience === newType
}

/** Os perfis que servem ao tipo de colaborador, na ordem recebida. O protegido entra sempre. */
export function rolesForType<
  T extends { id: string; audience: RoleAudience; isProtected: boolean },
>(roles: T[], type: CollaboratorType): T[] {
  return roles.filter((r) => r.isProtected || keepRoleOnTypeChange(r.audience, type))
}
