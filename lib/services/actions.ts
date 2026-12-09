'use server'
// Ações de servidor dos serviços. Cada ação: confere a clínica ativa e a permissão
// clinic_settings.services_edit, valida com o mesmo esquema da tela e grava com o contexto de
// auditoria assinado. A clínica vem de getOrgForWrite() (a ativa; o id da tela só é comparado),
// nunca do formulário; o banco confere de novo (RLS, restrições, gatilhos). Erro do banco vira chave de services.errors.*; o que não
// é conhecido vira "generic" e vai para o registro de erros.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import { parseServiceDraft, type ServiceDraft, type ServiceFormState } from './schema'

const fail = (error: string, fieldErrors: Record<string, string> = {}): ServiceFormState => ({
  ok: false,
  error,
  fieldErrors,
})

// Mensagem do banco -> chave de services.errors.*
const DB_ERRORS: [needle: string, key: string][] = [
  ['plan_requires_monthly_term', 'monthlyRequired'],
  ['tiers_require_discount', 'tiersNeedDiscount'],
  ['terms_require_plan', 'generic'],
  ['service_not_found', 'notFound'],
  ['vat_not_applicable', 'generic'],
  ['package_needs_pack', 'package_needs_pack'],
  ['pack_requires_package', 'generic'],
  ['too_many_packs', 'too_many_packs'],
  ['invalid_packs', 'pack_duplicate_sessions'],
  ['not_a_professional', 'notAProfessional'],
  ['professional_not_in_service', 'notAProfessional'],
  ['invalid_professionals', 'generic'],
  ['service_changed', 'serviceChanged'],
]

function mapDbError(error: { message: string; code?: string }, orgId: string): string {
  for (const [needle, key] of DB_ERRORS) if (error.message.includes(needle)) return key
  if (error.code === '42501') return 'forbidden'
  if (error.code === '23503') return 'inUse'
  logError(new Error(`services: ${error.code ?? ''} ${error.message}`), {
    route: 'services',
    orgId,
  })
  return 'generic'
}

async function context({ org, refusal }: OrgForWrite) {
  if (!org) return { refusal }
  const denied = { refusal: 'forbidden' as const }
  const permission = await checkPermission('clinic_settings.services_edit')
  if (!permission.allowed) return denied
  const client = await createAuditedServerClient()
  return client ? { refusal: null, org, client } : denied
}

/** Cria (sem id) ou atualiza (com id) o serviço, e troca faixas e vigências na mesma transação. */
export async function saveService(
  renderedOrgId: string,
  draft: ServiceDraft,
): Promise<ServiceFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId))
  if (ctx.refusal !== null) return fail(ctx.refusal)
  const { org, client } = ctx

  if (!z.uuid().optional().safeParse(draft.id).success) return fail('notFound')
  // Serviço existente: o banco só grava se ninguém gravou depois do que a tela viu (1.36-f).
  if (!z.iso.datetime({ offset: true }).nullable().safeParse(draft.updatedAt).success)
    return fail('serviceChanged')
  const parsed = parseServiceDraft(draft, org.locale, org.country)
  if (!parsed.ok) return fail('invalidValue', parsed.fieldErrors)

  const { service, tiers, terms, packs, professionals } = parsed.value
  const { error } = await client.rpc('save_service', {
    p_org: org.id,
    p_service: service,
    p_tiers: tiers,
    p_terms: terms,
    p_packs: packs,
    p_professionals: professionals,
    p_expected_updated_at: draft.updatedAt,
  })
  if (error) return fail(mapDbError(error, org.id))

  revalidatePath('/configuracoes/servicos')
  return { ok: true, error: null, fieldErrors: {} }
}

const statusChange = z.object({ id: z.uuid(), status: z.enum(['active', 'inactive']) })

/** Inativa ou reativa o serviço (some das escolhas novas; o histórico continua). */
export async function setServiceStatus(
  renderedOrgId: string,
  id: string,
  status: 'active' | 'inactive',
): Promise<ServiceFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId))
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!statusChange.safeParse({ id, status }).success) return fail('notFound')
  const { org, client } = ctx
  const { data, error } = await client
    .from('services')
    .update({ status })
    .eq('id', id)
    .eq('organization_id', org.id)
    .select('id')
  if (error) return fail(mapDbError(error, org.id))
  // RLS que não encontra a linha devolve 0 linhas, sem erro: é recusa.
  if (!data || data.length !== 1) return fail('notFound')
  revalidatePath('/configuracoes/servicos')
  return { ok: true, error: null, fieldErrors: {} }
}

/** Exclui o serviço (e as faixas e vigências). Serviço já usado por atendimentos/vendas é recusado. */
export async function deleteService(renderedOrgId: string, id: string): Promise<ServiceFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId))
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!z.uuid().safeParse(id).success) return fail('notFound')
  const { org, client } = ctx
  const { data, error } = await client
    .from('services')
    .delete()
    .eq('id', id)
    .eq('organization_id', org.id)
    .select('id')
  if (error) return fail(mapDbError(error, org.id))
  if (!data || data.length !== 1) return fail('notFound')
  revalidatePath('/configuracoes/servicos')
  return { ok: true, error: null, fieldErrors: {} }
}
