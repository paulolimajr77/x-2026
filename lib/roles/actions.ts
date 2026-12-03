'use server'
// Ações de servidor dos perfis de acesso. Cada ação: confere a clínica ativa e
// clinic_settings.roles_edit, valida com zod e chama save_role / delete_role com o contexto de
// auditoria assinado. A clínica vem de getOrgForWrite() (a ativa; o id da tela só é comparado),
// nunca do formulário; o banco confere de novo a permissão, o perfil e cada concessão.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { mapRoleDbError, parseRoleForm, roleSchema, type RoleFormState } from './schema'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PATH = '/configuracoes/perfis'

const fail = (error: string, fieldErrors: Record<string, string> = {}): RoleFormState => ({
  error,
  fieldErrors,
})

async function context(renderedOrgId: string) {
  const result = await getOrgForWrite(renderedOrgId)
  if (!result.org) return result
  const permission = await checkPermission('clinic_settings.roles_edit')
  return permission.allowed ? result : { org: null, refusal: 'forbidden' as const }
}

function dbFailure(error: { message: string }, orgId: string): RoleFormState {
  const key = mapRoleDbError(error)
  if (key === 'nameTaken') return fail('invalidValue', { name: key })
  if (key === 'generic') logError(error, { route: 'roles', orgId })
  return fail(key)
}

/** Deu certo: volta à lista. O menu depende das permissões, então a casca é redesenhada. */
function done(result: 'saved' | 'deleted'): never {
  revalidatePath('/', 'layout')
  redirect(`${PATH}?done=${result}`)
}

export async function saveRole(
  renderedOrgId: string,
  roleId: string | null,
  _: RoleFormState,
  fd: FormData,
): Promise<RoleFormState> {
  const { org, refusal } = await context(renderedOrgId)
  if (!org) return fail(refusal)
  if (roleId !== null && !UUID.test(roleId)) return fail('forbidden')
  const parsed = roleSchema.safeParse(parseRoleForm(fd))
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const name = String(issue.path[0] ?? '')
      if (name && !(name in fieldErrors)) fieldErrors[name] = issue.message
    }
    return fail('invalidValue', fieldErrors)
  }
  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { error } = await client.rpc('save_role', {
    p_org: org.id,
    p_role_id: roleId,
    p_name: parsed.data.name,
    p_description: parsed.data.description,
    p_grants: parsed.data.grants,
  })
  if (error) return dbFailure(error, org.id)
  done('saved')
}

export async function deleteRole(renderedOrgId: string, roleId: string): Promise<RoleFormState> {
  const { org, refusal } = await context(renderedOrgId)
  if (!org) return fail(refusal)
  if (!UUID.test(roleId)) return fail('forbidden')
  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { error } = await client.rpc('delete_role', { p_org: org.id, p_role_id: roleId })
  if (error) return dbFailure(error, org.id)
  done('deleted')
}
