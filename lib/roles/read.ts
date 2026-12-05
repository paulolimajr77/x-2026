// SÓ SERVIDOR. Lê um perfil da clínica pedida, com as permissões dele. Sempre filtra pela
// clínica: quem é de duas não abre o perfil de uma dentro da outra.
import 'server-only'
import { fromRows, fullState, type GrantRow, type GrantState } from '@/lib/permissions/matrix'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { RoleAudience } from '@/lib/team/role-fit'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type RoleDetail = {
  id: string
  name: string
  description: string
  isProtected: boolean
  audience: RoleAudience
  state: GrantState
}

export async function readRole(orgId: string, roleId: string): Promise<RoleDetail | null> {
  if (!UUID.test(roleId)) return null
  const db = await createSupabaseServerClient()
  const [role, grants] = await Promise.all([
    db
      .from('roles')
      .select('id, name, description, is_protected, audience')
      .eq('organization_id', orgId)
      .eq('id', roleId)
      .maybeSingle(),
    db
      .from('role_permissions')
      .select('permission_key, scope, level')
      .eq('organization_id', orgId)
      .eq('role_id', roleId),
  ])
  if (role.error) throw new Error(`Perfis: falha ao ler o perfil: ${role.error.message}`)
  if (grants.error) throw new Error(`Perfis: falha ao ler os acessos: ${grants.error.message}`)
  if (!role.data) return null
  const isProtected = Boolean(role.data.is_protected)
  return {
    id: role.data.id as string,
    name: role.data.name as string,
    description: (role.data.description as string | null) ?? '',
    isProtected,
    audience: role.data.audience as RoleAudience,
    // O perfil protegido não tem linhas: tem tudo.
    state: isProtected ? fullState() : fromRows((grants.data ?? []) as GrantRow[]),
  }
}
