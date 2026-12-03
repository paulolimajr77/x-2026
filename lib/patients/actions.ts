'use server'
// Ações de servidor dos pacientes e das duas listas do cadastro (canais de origem e convênios).
// Cada ação: confere a clínica ativa (getOrgForWrite; o id da tela só é comparado, nunca
// gravado) e a permissão, valida e grava com o contexto de auditoria assinado. O banco confere
// de novo (RLS, chaves compostas, gatilhos). Erro do banco vira chave de patients.errors.*; o
// que não é conhecido vira "generic" e vai para o registro de erros.
import { revalidatePath } from 'next/cache'
import { checkPermission } from '@/lib/auth/guards'
import { todayIn } from '@/lib/dates'
import { logError } from '@/lib/observability/log-error'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import {
  LIST_NAME_MAX,
  fullPatientSchema,
  isMinor,
  type ListFormState,
  type PatientFormState,
  type PatientLabel,
} from './schema'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const refuse = (error: string, fieldErrors: Record<string, string> = {}): PatientFormState => ({
  ok: false,
  error,
  fieldErrors,
})
const listFail = (error: string): ListFormState => ({ ok: false, error })
const LIST_OK: ListFormState = { ok: true, error: null }

type DbError = { message: string; code?: string }

function mapDbError(error: DbError, orgId: string): string {
  if (error.code === '42501') return 'forbidden'
  if (error.code === '23503') return 'invalidReference'
  if (error.code === '23505') return 'duplicateName'
  logError(new Error(`patients: ${error.code ?? ''} ${error.message}`), {
    route: 'patients',
    orgId,
  })
  return 'generic'
}

async function context(renderedOrgId: string, permission: PermissionKey) {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { refusal }
  const denied = { refusal: 'forbidden' as const }
  if (!(await checkPermission(permission)).allowed) return denied
  const client = await createAuditedServerClient()
  return client ? { refusal: null, org, client } : denied
}

/**
 * Cadastra o paciente. Se o telefone já é de alguém e o formulário não traz a decisão
 * (duplicateDecision), devolve quem usa o número e NÃO grava. Decisões: 'dependent' (com
 * responsibleId e relationship) ou 'create_anyway'.
 */
export async function createPatient(
  renderedOrgId: string,
  _prev: PatientFormState,
  formData: FormData,
): Promise<PatientFormState> {
  const ctx = await context(renderedOrgId, 'patients.create')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx

  const fields: Record<string, string> = {}
  for (const [name, value] of formData.entries()) {
    if (typeof value === 'string') fields[name] = value
  }
  const decision = fields.duplicateDecision
  if (decision === 'dependent') {
    if (!UUID_RE.test(fields.responsibleId ?? '')) return refuse('invalidReference')
    fields.responsible_patient_id = fields.responsibleId
    fields.responsible_relationship = fields.relationship ?? ''
  }

  const today = todayIn(org.timezone)
  const parsed = fullPatientSchema(org.country, today).safeParse(fields)
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      fieldErrors[String(issue.path[0])] ??= issue.message
    }
    return refuse('review', fieldErrors)
  }
  const { guardian_consent, ...row } = parsed.data

  if (decision !== 'dependent' && decision !== 'create_anyway') {
    const { data, error } = await client.rpc('find_patients_by_phone', {
      p_org: org.id,
      p_phone: row.phone_e164,
    })
    if (error) return refuse(mapDbError(error, org.id))
    const found = (data ?? []) as { id: string; full_name: string }[]
    if (found.length > 0) {
      return {
        ok: false,
        error: null,
        fieldErrors: {},
        duplicates: found.map((p) => ({ id: p.id, name: p.full_name })),
      }
    }
  }

  const consented = guardian_consent && row.birth_date !== null && isMinor(row.birth_date, today)
  const { error } = await client.from('patients').insert({
    ...row,
    organization_id: org.id,
    guardian_consent_at: consented ? new Date().toISOString() : null,
  })
  if (error) {
    if (error.message.includes('invalid_birth_date')) {
      return refuse('review', { birth_date: 'invalidBirthDate' })
    }
    return refuse(mapDbError(error, org.id))
  }

  revalidatePath('/pacientes')
  return { ok: true, error: null, fieldErrors: {} }
}

/** Rótulos para escolher um paciente (responsável, "indicado por"). Não grava nada. */
export async function searchPatients(
  renderedOrgId: string,
  query: string,
): Promise<{ ok: boolean; error: string | null; patients: PatientLabel[] }> {
  const none = (error: string) => ({ ok: false, error, patients: [] })
  const ctx = await context(renderedOrgId, 'patients.view')
  if (ctx.refusal !== null) return none(ctx.refusal)
  const { org, client } = ctx
  const { data, error } = await client.rpc('search_patient_labels', {
    p_org: org.id,
    p_query: String(query).slice(0, 120),
    p_limit: 8,
  })
  if (error) return none(mapDbError(error, org.id))
  return { ok: true, error: null, patients: (data ?? []) as PatientLabel[] }
}

// ---------------------------------------------------------------------------
// Canais de origem e convênios (clinic_settings.profile_edit). Nada se apaga.
// ---------------------------------------------------------------------------

const LIST_PERMISSION = 'clinic_settings.profile_edit'

function listName(formData: FormData): string | null {
  const name = String(formData.get('name') ?? '').trim()
  return name.length >= 1 && name.length <= LIST_NAME_MAX ? name : null
}

async function insertName(
  renderedOrgId: string,
  table: 'lead_channels' | 'insurances',
  formData: FormData,
): Promise<ListFormState> {
  const ctx = await context(renderedOrgId, LIST_PERMISSION)
  if (ctx.refusal !== null) return listFail(ctx.refusal)
  const { org, client } = ctx
  const name = listName(formData)
  if (!name) return listFail('listNameRequired')
  const { error } = await client.from(table).insert({ organization_id: org.id, name })
  if (error) return listFail(mapDbError(error, org.id))
  revalidatePath('/pacientes')
  return LIST_OK
}

async function updateItem(
  renderedOrgId: string,
  table: 'lead_channels' | 'insurances',
  id: string,
  changes: () => Record<string, unknown> | null,
): Promise<ListFormState> {
  const ctx = await context(renderedOrgId, LIST_PERMISSION)
  if (ctx.refusal !== null) return listFail(ctx.refusal)
  const { org, client } = ctx
  if (!UUID_RE.test(id)) return listFail('notFound')
  const values = changes()
  if (!values) return listFail('listNameRequired')
  const { data, error } = await client
    .from(table)
    .update(values)
    .eq('id', id)
    .eq('organization_id', org.id)
    .select('id')
  if (error) return listFail(mapDbError(error, org.id))
  // RLS que não encontra a linha devolve 0 linhas, sem erro: é recusa.
  if (!data || data.length !== 1) return listFail('notFound')
  revalidatePath('/pacientes')
  return LIST_OK
}

export async function addLeadChannel(
  renderedOrgId: string,
  _prev: ListFormState,
  formData: FormData,
): Promise<ListFormState> {
  return insertName(renderedOrgId, 'lead_channels', formData)
}

/** Arquiva (some das escolhas novas) ou reativa um canal. */
export async function setLeadChannelArchived(
  renderedOrgId: string,
  id: string,
  archived: boolean,
): Promise<ListFormState> {
  return updateItem(renderedOrgId, 'lead_channels', id, () => ({
    archived_at: archived ? new Date().toISOString() : null,
  }))
}

export async function addInsurance(
  renderedOrgId: string,
  _prev: ListFormState,
  formData: FormData,
): Promise<ListFormState> {
  return insertName(renderedOrgId, 'insurances', formData)
}

export async function renameInsurance(
  renderedOrgId: string,
  id: string,
  _prev: ListFormState,
  formData: FormData,
): Promise<ListFormState> {
  return updateItem(renderedOrgId, 'insurances', id, () => {
    const name = listName(formData)
    return name ? { name } : null
  })
}

export async function setInsuranceActive(
  renderedOrgId: string,
  id: string,
  active: boolean,
): Promise<ListFormState> {
  return updateItem(renderedOrgId, 'insurances', id, () => ({ active: active === true }))
}
