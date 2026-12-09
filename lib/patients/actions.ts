'use server'
// Ações de servidor dos pacientes e das duas listas do cadastro (canais de origem e convênios).
// Cada ação: confere a clínica ativa (getOrgForWrite; o id da tela só é comparado, nunca
// gravado) e a permissão, valida e grava com o contexto de auditoria assinado. O banco confere
// de novo (RLS, chaves compostas, gatilhos). Erro do banco vira chave de patients.errors.*; o
// que não é conhecido vira "generic" e vai para o registro de erros.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { todayIn } from '@/lib/dates'
import { logError } from '@/lib/observability/log-error'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient, Database } from '@/lib/supabase/types'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import {
  LIST_NAME_MAX,
  billingFromResponsible,
  fullPatientSchema,
  isMinor,
  quickPatientSchema,
  toPatientLabel,
  type BillingPrefill,
  type DuplicatePatient,
  type ListFormState,
  type PatientFormState,
  type PatientLabel,
  type ResponsibleResult,
} from './schema'

const refuse = (error: string, fieldErrors: Record<string, string> = {}): PatientFormState => ({
  ok: false,
  error,
  fieldErrors,
})
const listFail = (error: string): ListFormState => ({ ok: false, error })
const LIST_OK: ListFormState = { ok: true, error: null }

type DbError = { message: string; code?: string }

// Mensagem do banco -> chave de patients.errors.*
const DB_ERRORS: [needle: string, key: string][] = [
  ['responsible_is_dependent', 'responsibleIsDependent'],
  ['patient_has_dependents', 'patientHasDependents'],
  ['guardian_consent_not_minor', 'consentNotMinor'],
  ['guardian_consent_locked', 'consentLocked'],
  ['patient_open_changed', 'openChanged'],
  ['patient_changed', 'patientChanged'],
]

/** 0 linhas gravadas: o paciente ainda existe na clínica = a versão mudou (1.41-6); senão, sumiu. */
async function refuseNoRows(
  client: AppSupabaseClient,
  orgId: string,
  patientId: string,
): Promise<PatientFormState> {
  const { data, error } = await client
    .from('patients')
    .select('id')
    .eq('id', patientId)
    .eq('organization_id', orgId)
    .is('archived_at', null)
    .maybeSingle()
  if (error) return refuse(mapDbError(error, orgId))
  return refuse(data ? 'patientChanged' : 'notFound')
}

function mapDbError(error: DbError, orgId: string): string {
  for (const [needle, key] of DB_ERRORS) if (error.message.includes(needle)) return key
  if (error.message?.includes('patient_has_open_appointments')) return 'patientHasOpenAppointments'
  if (error.code === '42501') return 'forbidden'
  if (error.code === '23503') return 'invalidReference'
  if (error.code === '23505') return 'duplicateName'
  logError(new Error(`patients: ${error.code ?? ''} ${error.message}`), {
    route: 'patients',
    orgId,
  })
  return 'generic'
}

/** `alternative`: outra permissão que também serve. */
async function context(
  { org, refusal }: OrgForWrite,
  permission: PermissionKey,
  alternative?: PermissionKey,
) {
  if (!org) return { refusal }
  const denied = { refusal: 'forbidden' as const }
  if (
    !(await checkPermission(permission)).allowed &&
    !(alternative && (await checkPermission(alternative)).allowed)
  ) {
    return denied
  }
  const client = await createAuditedServerClient()
  return client ? { refusal: null, org, client } : denied
}

type PhoneOwner = { id: string; full_name: string; responsible_patient_id: string | null }

/**
 * Quem pode ser o responsável de quem usa o mesmo número: o próprio titular ou, quando o
 * número é de um dependente, o titular dele (que pode ter outro telefone). Arquivado não.
 */
async function responsiblesFor(
  client: AppSupabaseClient,
  orgId: string,
  found: PhoneOwner[],
): Promise<{ list: DuplicatePatient[] } | { error: DbError }> {
  const names = new Map(
    found.filter((p) => !p.responsible_patient_id).map((p) => [p.id, p.full_name]),
  )
  const ids = [...new Set(found.map((p) => p.responsible_patient_id ?? p.id))]
  const missing = ids.filter((id) => !names.has(id))
  if (missing.length > 0) {
    const { data, error } = await client
      .from('patients')
      .select('id, full_name')
      .eq('organization_id', orgId)
      .in('id', missing)
      .is('archived_at', null)
    if (error) return { error }
    for (const p of (data ?? []) as { id: string; full_name: string }[])
      names.set(p.id, p.full_name)
  }
  return { list: ids.flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : [])) }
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
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'patients.create')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx

  // Os campos fullPatientSchema valida (abaixo); aqui, que o envio é mesmo um formulário.
  if (!z.instanceof(FormData).safeParse(formData).success) return refuse('review')
  const fields: Record<string, string> = {}
  for (const [name, value] of formData.entries()) {
    if (typeof value === 'string') fields[name] = value
  }
  const decision = fields.duplicateDecision
  if (decision === 'dependent') {
    if (!z.uuid().safeParse(fields.responsibleId).success) return refuse('invalidReference')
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
    const found = (data ?? []) as PhoneOwner[]
    if (found.length > 0) {
      const holders = await responsiblesFor(client, org.id, found)
      if ('error' in holders) return refuse(mapDbError(holders.error, org.id))
      return {
        ok: false,
        error: null,
        fieldErrors: {},
        duplicates: found.map((p) => ({ id: p.id, name: p.full_name })),
        responsibles: holders.list,
      }
    }
  }

  const consented = guardian_consent && row.birth_date !== null && isMinor(row.birth_date, today)
  // O id nasce aqui para voltar à tela sem exigir que quem cadastra também possa ler a linha.
  const id = crypto.randomUUID()
  const { error } = await client.from('patients').insert({
    ...row,
    id,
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
  return { ok: true, error: null, fieldErrors: {}, createdId: id }
}

/**
 * Responsável que ainda não era paciente: ficha simples de titular, só nome e telefone. Se o
 * número já é de alguém, NÃO grava e devolve os titulares que o usam, para a pessoa escolher.
 */
export async function createResponsible(
  renderedOrgId: string,
  input: { full_name: string; phone: string },
): Promise<ResponsibleResult> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'patients.create')
  if (ctx.refusal !== null) return { ok: false, error: ctx.refusal, fieldErrors: {} }
  const { org, client } = ctx

  const parsed = quickPatientSchema(org.country).safeParse({
    full_name: input.full_name,
    phone: input.phone,
    preferred_name: '',
    chief_complaint: '',
  })
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      fieldErrors[String(issue.path[0])] ??= issue.message
    }
    return { ok: false, error: 'review', fieldErrors }
  }
  const { full_name, phone_e164 } = parsed.data

  const { data, error } = await client.rpc('find_patients_by_phone', {
    p_org: org.id,
    p_phone: phone_e164,
  })
  if (error) return { ok: false, error: mapDbError(error, org.id), fieldErrors: {} }
  const found = (data ?? []) as PhoneOwner[]
  if (found.length > 0) {
    // Quem pode ser escolhido: o titular dono do número ou, se o número é de um dependente, o
    // titular dele (o mesmo critério do aviso de telefone repetido do cadastro).
    const holders = await responsiblesFor(client, org.id, found)
    if ('error' in holders) {
      return { ok: false, error: mapDbError(holders.error, org.id), fieldErrors: {} }
    }
    const owners = new Set(found.map((p) => p.id))
    // A busca por telefone não devolve o nome preferido: o rótulo fica só com o nome completo.
    const existing = holders.list.map((h) =>
      toPatientLabel({
        id: h.id,
        full_name: h.name,
        preferred_name: null,
        phone_e164: owners.has(h.id) ? phone_e164 : null,
      }),
    )
    return { ok: false, error: 'phoneInUse', fieldErrors: {}, existing }
  }

  const { data: created, error: insertError } = await client
    .from('patients')
    .insert({ organization_id: org.id, full_name, phone_e164 })
    .select('id, full_name, preferred_name, phone_e164')
    .single()
  if (insertError) return { ok: false, error: mapDbError(insertError, org.id), fieldErrors: {} }

  revalidatePath('/pacientes')
  return { ok: true, patient: toPatientLabel(created) }
}

/**
 * Dados do responsável para preencher a faturação do paciente. Só lê: a pessoa ainda revê e
 * edita antes de gravar o cadastro.
 */
export async function getResponsibleBilling(
  renderedOrgId: string,
  patientId: string,
): Promise<{ ok: true; data: BillingPrefill } | { ok: false; error: string }> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'patients.view')
  if (ctx.refusal !== null) return { ok: false, error: ctx.refusal }
  const { org, client } = ctx
  if (!z.uuid().safeParse(patientId).success) return { ok: false, error: 'invalidReference' }
  const { data, error } = await client
    .from('patients')
    .select('full_name, birth_date, phone_e164, email')
    .eq('organization_id', org.id)
    .eq('id', patientId)
    .maybeSingle()
  if (error) return { ok: false, error: mapDbError(error, org.id) }
  if (!data) return { ok: false, error: 'invalidReference' }
  // O documento só sai pela função que registra a leitura.
  const revealed = await client.rpc('reveal_patient_tax_id', {
    p_org: org.id,
    p_patient_id: patientId,
  })
  if (revealed.error) return { ok: false, error: mapDbError(revealed.error, org.id) }
  return {
    ok: true,
    data: billingFromResponsible({ ...data, tax_id: (revealed.data ?? null) as string | null }),
  }
}

/**
 * Revela o documento (CPF/NIF) do paciente pela função do banco, registrando a leitura.
 * O documento nunca é enviado ao navegador em outras leituras.
 */
export async function revealPatientTaxId(
  renderedOrgId: string,
  patientId: string,
): Promise<{ ok: true; taxId: string | null } | { ok: false; error: string }> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'patients.view')
  if (ctx.refusal !== null) return { ok: false, error: ctx.refusal }
  const { org, client } = ctx
  if (!z.uuid().safeParse(patientId).success) return { ok: false, error: 'invalidReference' }
  const { data, error } = await client.rpc('reveal_patient_tax_id', {
    p_org: org.id,
    p_patient_id: patientId,
  })
  if (error) return { ok: false, error: mapDbError(error, org.id) }
  return { ok: true, taxId: (data ?? null) as string | null }
}

/**
 * Rótulos para escolher um paciente (responsável, "indicado por"). `onlyHolders`: só quem
 * pode ser responsável. Não grava nada.
 */
export async function searchPatients(
  renderedOrgId: string,
  query: string,
  onlyHolders = false,
): Promise<{ ok: boolean; error: string | null; patients: PatientLabel[] }> {
  const none = (error: string) => ({ ok: false, error, patients: [] })
  // Quem agenda escolhe o paciente pelo nome, mesmo sem ver o cadastro (o banco aceita os dois).
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'patients.view', 'agenda.create')
  if (ctx.refusal !== null) return none(ctx.refusal)
  const { org, client } = ctx
  const { data, error } = await client.rpc('search_patient_labels', {
    p_org: org.id,
    p_query: z.coerce.string().parse(query).slice(0, 120),
    p_limit: 8,
    p_only_holders: onlyHolders === true,
  })
  if (error) return none(mapDbError(error, org.id))
  return { ok: true, error: null, patients: (data ?? []) as PatientLabel[] }
}

// ---------------------------------------------------------------------------
// Edição, situação (ativo/inativo) e arquivamento ("excluir") do paciente.
// ---------------------------------------------------------------------------

/**
 * Edita o paciente. O documento (CPF/NIF) só entra na gravação quando preenchido; vazio
 * mantém o atual. Campos que o formulário não mostra não são tocados. O updated_at que a
 * tela viu filtra a gravação: se o registro mudou, nada é salvo.
 */
export async function updatePatient(
  renderedOrgId: string,
  patientId: string,
  _prev: PatientFormState,
  formData: FormData,
): Promise<PatientFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'patients.edit')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!z.uuid().safeParse(patientId).success) return refuse('notFound')

  const fields: Record<string, string> = {}
  for (const [name, value] of formData.entries()) {
    if (typeof value === 'string') fields[name] = value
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

  const updateRow: Database['public']['Tables']['patients']['Update'] = { ...row }
  // Documento vazio = mantém o atual: não entra na gravação.
  if (row.tax_id === null) delete updateRow.tax_id
  // Documento de faturação vazio também mantém o atual, salvo se quem paga mudou: o documento
  // antigo não pode ficar junto do novo nome.
  if (row.billing_tax_id === null) {
    const samePayer =
      (fields.prev_billing_kind ?? row.billing_kind) === row.billing_kind &&
      (fields.prev_billing_name ?? row.billing_name ?? '') === (row.billing_name ?? '')
    if (samePayer) delete updateRow.billing_tax_id
  }

  const consented = guardian_consent && row.birth_date !== null && isMinor(row.birth_date, today)
  if (consented) updateRow.guardian_consent_at = new Date().toISOString()

  // Trava de versão obrigatória (1.32-G): sem o updated_at que a tela viu, nada é gravado.
  const seen = fields.updated_at ?? ''
  if (seen === '') return refuse('patientChanged')
  const query = client
    .from('patients')
    .update(updateRow)
    .eq('id', patientId)
    .eq('organization_id', org.id)
    .is('archived_at', null)
    .eq('updated_at', seen)
  const { data, error } = await query.select('id')
  if (error) {
    if (error.message.includes('invalid_birth_date')) {
      return refuse('review', { birth_date: 'invalidBirthDate' })
    }
    return refuse(mapDbError(error, org.id))
  }
  if (!data || data.length !== 1) return refuseNoRows(client, org.id, patientId)

  revalidatePath('/pacientes')
  return { ok: true, error: null, fieldErrors: {} }
}

/** Desmarca todos os atendimentos em aberto e exclui (arquiva) o paciente. */
export async function archivePatientCancelling(
  renderedOrgId: string,
  patientId: string,
  seenUpdatedAt: string,
  expected: number,
  reason: string,
): Promise<PatientFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'patients.edit')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const allowed = await context(await getOrgForWrite(renderedOrgId), 'patients.archive')
  if (allowed.refusal !== null) return refuse(allowed.refusal)
  const { org, client } = ctx
  if (!z.uuid().safeParse(patientId).success) return refuse('notFound')
  const { error } = await client.rpc('archive_patient_cancelling', {
    p_org: org.id,
    p_patient_id: patientId,
    p_seen: seenUpdatedAt,
    p_expected: expected,
    p_reason: reason,
  })
  if (error) return refuse(mapDbError(error, org.id))
  revalidatePath('/pacientes')
  revalidatePath('/agenda')
  return { ok: true, error: null, fieldErrors: {} }
}

/** Ativa ou inativa o paciente (o histórico continua). */
export async function setPatientStatus(
  renderedOrgId: string,
  id: string,
  status: boolean | 'active' | 'inactive',
  seenUpdatedAt?: string | FormData | { updated_at?: string | null } | null,
): Promise<PatientFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'patients.edit')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  if (!z.uuid().safeParse(id).success) return refuse('notFound')
  const normalized = typeof status === 'boolean' ? (status ? 'active' : 'inactive') : status
  if (normalized !== 'active' && normalized !== 'inactive') return refuse('notFound')
  const { org, client } = ctx

  let seen = ''
  if (typeof seenUpdatedAt === 'string') seen = seenUpdatedAt
  else if (seenUpdatedAt instanceof FormData) seen = String(seenUpdatedAt.get('updated_at') ?? '')
  else if (seenUpdatedAt && typeof seenUpdatedAt === 'object')
    seen = String((seenUpdatedAt as { updated_at?: string | null }).updated_at ?? '')
  // Trava de versão obrigatória (1.32-G): sem o updated_at que a tela viu, nada é gravado.
  if (seen === '') return refuse('patientChanged')

  const query = client
    .from('patients')
    .update({ status: normalized })
    .eq('id', id)
    .eq('organization_id', org.id)
    .is('archived_at', null)
    .eq('updated_at', seen)
  const { data, error } = await query.select('id')
  if (error) return refuse(mapDbError(error, org.id))
  if (!data || data.length !== 1) return refuseNoRows(client, org.id, id)

  revalidatePath('/pacientes')
  return { ok: true, error: null, fieldErrors: {} }
}

/** Arquiva ("exclui") o paciente. Exige patients.edit E patients.archive. */
export async function archivePatient(
  renderedOrgId: string,
  id: string,
  seenUpdatedAt?: string | FormData | { updated_at?: string | null } | null,
): Promise<PatientFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'patients.edit')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  if (!z.uuid().safeParse(id).success) return refuse('notFound')
  const archivePerm = await checkPermission('patients.archive')
  if (!archivePerm.allowed) return refuse('forbidden')
  const { org, client } = ctx

  let seen = ''
  if (typeof seenUpdatedAt === 'string') seen = seenUpdatedAt
  else if (seenUpdatedAt instanceof FormData) seen = String(seenUpdatedAt.get('updated_at') ?? '')
  else if (seenUpdatedAt && typeof seenUpdatedAt === 'object')
    seen = String((seenUpdatedAt as { updated_at?: string | null }).updated_at ?? '')
  // Trava de versão obrigatória (1.32-G): sem o updated_at que a tela viu, nada é gravado.
  if (seen === '') return refuse('patientChanged')

  const query = client
    .from('patients')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', id)
    .eq('organization_id', org.id)
    .is('archived_at', null)
    .eq('updated_at', seen)
  const { data, error } = await query.select('id')
  if (error) return refuse(mapDbError(error, org.id))
  if (!data || data.length !== 1) return refuseNoRows(client, org.id, id)

  revalidatePath('/pacientes')
  return { ok: true, error: null, fieldErrors: {} }
}

// ---------------------------------------------------------------------------
// Canais de origem e convênios (clinic_settings.profile_edit). Nada se apaga.
// ---------------------------------------------------------------------------

const LIST_PERMISSION = 'clinic_settings.profile_edit'

/** O campo "name" das duas listas. */
const listName = z.string().trim().min(1).max(LIST_NAME_MAX)

async function insertName(
  write: OrgForWrite,
  table: 'lead_channels' | 'insurances',
  name: z.ZodSafeParseResult<string>,
): Promise<ListFormState> {
  const ctx = await context(write, LIST_PERMISSION)
  if (ctx.refusal !== null) return listFail(ctx.refusal)
  const { org, client } = ctx
  if (!name.success) return listFail('listNameRequired')
  const { error } = await client.from(table).insert({ organization_id: org.id, name: name.data })
  if (error) return listFail(mapDbError(error, org.id))
  revalidatePath('/pacientes')
  return LIST_OK
}

async function updateItem(
  write: OrgForWrite,
  table: 'lead_channels' | 'insurances',
  id: z.ZodSafeParseResult<string>,
  changes: () => Database['public']['Tables']['lead_channels' | 'insurances']['Update'] | null,
): Promise<ListFormState> {
  const ctx = await context(write, LIST_PERMISSION)
  if (ctx.refusal !== null) return listFail(ctx.refusal)
  const { org, client } = ctx
  if (!id.success) return listFail('notFound')
  const values = changes()
  if (!values) return listFail('listNameRequired')
  const { data, error } = await client
    .from(table)
    .update(values)
    .eq('id', id.data)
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
  return insertName(
    await getOrgForWrite(renderedOrgId),
    'lead_channels',
    listName.safeParse(formData.get('name')),
  )
}

/** Arquiva (some das escolhas novas) ou reativa um canal. */
export async function setLeadChannelArchived(
  renderedOrgId: string,
  id: string,
  archived: boolean,
): Promise<ListFormState> {
  return updateItem(
    await getOrgForWrite(renderedOrgId),
    'lead_channels',
    z.uuid().safeParse(id),
    () => ({
      archived_at: archived ? new Date().toISOString() : null,
    }),
  )
}

export async function addInsurance(
  renderedOrgId: string,
  _prev: ListFormState,
  formData: FormData,
): Promise<ListFormState> {
  return insertName(
    await getOrgForWrite(renderedOrgId),
    'insurances',
    listName.safeParse(formData.get('name')),
  )
}

export async function renameInsurance(
  renderedOrgId: string,
  id: string,
  _prev: ListFormState,
  formData: FormData,
): Promise<ListFormState> {
  return updateItem(
    await getOrgForWrite(renderedOrgId),
    'insurances',
    z.uuid().safeParse(id),
    () => {
      const name = listName.safeParse(formData.get('name'))
      return name.success ? { name: name.data } : null
    },
  )
}

export async function setInsuranceActive(
  renderedOrgId: string,
  id: string,
  active: boolean,
): Promise<ListFormState> {
  return updateItem(
    await getOrgForWrite(renderedOrgId),
    'insurances',
    z.uuid().safeParse(id),
    () => ({ active: active === true }),
  )
}
