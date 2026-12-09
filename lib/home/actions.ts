'use server'
// Ações do Início (1.22): esconder o guia (vale para a pessoa) e pular a importação (grava o
// marco da clínica). Cada ação: clínica ativa (getOrgForWrite: a ativa, e a tela tem de ser dela)
// -> permissão -> gravação com o contexto de auditoria assinado. O banco confere de novo.
import { revalidatePath } from 'next/cache'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'

export type HomeActionState = { ok: boolean; error: string | null }

const fail = (error: string): HomeActionState => ({ ok: false, error })
const done: HomeActionState = { ok: true, error: null }

function mapError(error: { code?: string; message: string }, orgId: string): HomeActionState {
  if (error.code === '42501') return fail('forbidden')
  logError(error, { route: 'inicio', orgId })
  return fail('generic')
}

/** "Pular guia": esconde o guia no vínculo da própria pessoa (sem permissão especial). */
export async function skipSetupGuide(renderedOrgId: string): Promise<HomeActionState> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { error } = await client.rpc('hide_setup_guide', { p_org: org.id })
  if (error) return mapError(error, org.id)
  revalidatePath('/')
  return done
}

/** "Pular" no passo de importação: grava org_settings.import_skipped_at (profile_edit). */
export async function skipImportStep(renderedOrgId: string): Promise<HomeActionState> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
  if (!(await checkPermission('clinic_settings.profile_edit')).allowed) return fail('forbidden')
  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { error } = await client.rpc('skip_import_step', { p_org: org.id })
  if (error) return mapError(error, org.id)
  revalidatePath('/')
  return done
}
