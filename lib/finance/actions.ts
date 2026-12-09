'use server'
// Ações de servidor do financeiro: lançamentos e categorias. Cada ação: confere a clínica ativa
// (getOrgForWrite; o id da tela só é comparado, nunca gravado) e a permissão, valida e grava com
// o contexto de auditoria assinado. O banco confere de novo (RLS, chaves compostas, gatilhos).
// Erro do banco vira chave de finance.errors.*; o que não é conhecido vira "generic" e vai para
// o registro de erros.
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/supabase/types'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import {
  contactRowSchema,
  receiptSchema,
  saleSummarySchema,
  type Receipt,
  type SaleSummary,
} from './details'
import {
  CATEGORY_NAME_MAX,
  ENTRY_KINDS,
  entryChanges,
  isCivilDay,
  newEntryRows,
  readEntryForm,
  type EntryKind,
  type FinanceState,
} from './schema'
import { paidAtFor, todayIn, type EntryStatus } from './status'

const PATH = '/financeiro/lancamentos'
// Instante como o banco o devolve; vai de volta na consulta sem conversão (microssegundos).
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/

const refuse = (error: string, fieldErrors: Record<string, string> = {}): FinanceState => ({
  ok: false,
  error,
  fieldErrors,
})

function done(): FinanceState {
  revalidatePath(PATH)
  // O painel do atendimento, na agenda, mostra o mesmo lançamento.
  revalidatePath('/agenda')
  return { ok: true, error: null, fieldErrors: {} }
}

type DbError = { message: string; code?: string }

// Mensagem do banco -> chave de finance.errors.*
const DB_ERRORS: [needle: string, key: string][] = [
  ['invalid_payment_method', 'invalidMethod'],
  ['entry_not_found', 'notFound'],
  ['entry_already_paid', 'alreadyPaid'],
  ['invalid_entries', 'invalidEntries'],
  ['category_archived', 'categoryArchived'],
  ['entry_not_paid', 'entryNotPaid'],
  ['entry_changed', 'entryChanged'],
  ['receipt_unavailable', 'receiptUnavailable'],
  ['sale_patient_mismatch', 'salePatientMismatch'],
  ['sale_cancelled', 'saleCancelled'],
  ['sale_entry_locked', 'saleEntryLocked'],
  ['paid_entry_locked', 'paidEntryLocked'],
  ['reopen_window_closed', 'reopenWindowClosed'],
  ['reason_required', 'reasonRequired'],
]

function dbFailure(error: DbError, orgId: string): FinanceState {
  for (const [needle, key] of DB_ERRORS) if (error.message.includes(needle)) return refuse(key)
  if (error.code === '42501') return refuse('forbidden')
  if (error.code === '23503') return refuse('invalidReference')
  if (error.code === '23505') return refuse('duplicateName')
  logError(new Error(`finance: ${error.code ?? ''} ${error.message}`), { route: 'finance', orgId })
  return refuse('generic')
}

/** Basta uma das permissões (a regra de verdade é a do banco, que confere de novo). */
async function contextAny({ org, refusal }: OrgForWrite, permissions: PermissionKey[]) {
  if (!org) return { refusal }
  const denied = { refusal: 'forbidden' as const }
  let allowed = false
  for (const permission of permissions) {
    if ((await checkPermission(permission)).allowed) {
      allowed = true
      break
    }
  }
  if (!allowed) return denied
  const client = await createAuditedServerClient()
  return client ? { refusal: null, org, client } : denied
}

function context(write: OrgForWrite, permission: PermissionKey) {
  return contextAny(write, [permission])
}

/** A chave de finance.errors.* de um erro do banco. */
function failureKey(error: DbError, orgId: string): string {
  return dbFailure(error, orgId).error ?? 'generic'
}

function fieldsOf(formData: FormData): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const [name, value] of formData.entries()) {
    if (typeof value === 'string') fields[name] = value
  }
  return fields
}

/**
 * Nova receita ou despesa; com repetição, grava todas as ocorrências de uma vez. O identificador
 * do pedido nasce com o painel: reenviar não grava de novo.
 */
export async function createEntry(
  renderedOrgId: string,
  kind: EntryKind,
  _prev: FinanceState,
  formData: FormData,
): Promise<FinanceState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'finance.create')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!z.enum(ENTRY_KINDS).safeParse(kind).success) return refuse('generic')

  const fields = fieldsOf(formData)
  const requestId = fields.client_request_id ?? ''
  if (!z.uuid().safeParse(requestId).success) return refuse('invalidEntries')

  const now = new Date()
  const read = readEntryForm(fields, { kind, today: todayIn(org.timezone, now) })
  if (!read.ok) return refuse('review', read.fieldErrors)

  const { error } = await client.rpc('create_finance_entries', {
    p_org: org.id,
    p_entries: newEntryRows(read.data, {
      kind,
      timeZone: org.timezone,
      now,
      groupId: randomUUID(),
    }),
    p_request_id: requestId,
  })
  return error ? dbFailure(error, org.id) : done()
}

/**
 * Edita só a ocorrência escolhida: o tipo e a repetição não mudam. A tela manda o updated_at que
 * viu: se o lançamento mudou desde então (um pagamento, outra edição), nada é gravado.
 */
export async function updateEntry(
  renderedOrgId: string,
  entryId: string,
  _prev: FinanceState,
  formData: FormData,
): Promise<FinanceState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'finance.edit')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!z.uuid().safeParse(entryId).success) return refuse('notFound')
  const fields = fieldsOf(formData)
  const seen = fields.updated_at ?? ''
  if (!INSTANT_RE.test(seen)) return refuse('entryChanged')

  const found = await client
    .from('finance_entries')
    .select('kind, status, paid_at, paid_method, sale_id')
    .eq('id', entryId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (found.error) return dbFailure(found.error, org.id)
  if (!found.data) return refuse('notFound')
  const current = found.data as {
    kind: EntryKind
    status: EntryStatus
    paid_at: string | null
    paid_method: string | null
    sale_id: string | null
  }

  const now = new Date()
  const read = readEntryForm(
    // A repetição não se edita: o que vier dela no formulário é descartado.
    { ...fields, recurrence: 'single' },
    { kind: current.kind, today: todayIn(org.timezone, now) },
  )
  if (!read.ok) return refuse('review', read.fieldErrors)

  // Parcela de venda: o valor só muda pelo ajuste da venda (o banco recusa também).
  const { amount_cents, ...rest } = entryChanges(read.data, current, {
    timeZone: org.timezone,
    now,
  })
  const { data, error } = await client
    .from('finance_entries')
    .update(current.sale_id === null ? { amount_cents, ...rest } : rest)
    .eq('id', entryId)
    .eq('organization_id', org.id)
    .eq('updated_at', seen)
    .select('id')
  if (error) return dbFailure(error, org.id)
  // 0 linhas, sem erro: o lançamento mudou (ou saiu) depois que a tela o leu.
  return data?.length === 1 ? done() : refuse('entryChanged')
}

export async function deleteEntry(renderedOrgId: string, entryId: string): Promise<FinanceState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'finance.delete')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!z.uuid().safeParse(entryId).success) return refuse('notFound')
  // Parcela de venda não se elimina aqui: some pelo ajuste ou pelo cancelamento da venda.
  const found = await client
    .from('finance_entries')
    .select('sale_id')
    .eq('id', entryId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (found.error) return dbFailure(found.error, org.id)
  if (found.data?.sale_id) return refuse('saleEntryLocked')
  const { data, error } = await client
    .from('finance_entries')
    .delete()
    .eq('id', entryId)
    .eq('organization_id', org.id)
    .select('id')
  if (error) return dbFailure(error, org.id)
  return data?.length === 1 ? done() : refuse('notFound')
}

/** "Marcar recebido/pago": confirma o dia e a forma. */
export async function markEntryPaid(
  renderedOrgId: string,
  entryId: string,
  _prev: FinanceState,
  formData: FormData,
): Promise<FinanceState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'finance.edit')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!z.uuid().safeParse(entryId).success) return refuse('notFound')

  const fields = fieldsOf(formData)
  const day = (fields.paid_day ?? '').trim()
  const now = new Date()
  if (!isCivilDay(day)) return refuse('review', { paid_day: 'invalidDate' })
  if (day > todayIn(org.timezone, now)) return refuse('review', { paid_day: 'futureDate' })

  const { error } = await client.rpc('mark_entry_paid', {
    p_org: org.id,
    p_entry_id: entryId,
    p_paid_at: paidAtFor(day, org.timezone, now),
    p_method: (fields.paid_method ?? '').trim().slice(0, 40) || null,
  })
  return error ? dbFailure(error, org.id) : done()
}

// ---------------------------------------------------------------------------
// Categorias (finance.edit). Nada se apaga: arquiva.
// ---------------------------------------------------------------------------

function categoryName(formData: FormData): string | null {
  const name = String(formData.get('name') ?? '').trim()
  return name.length >= 1 && name.length <= CATEGORY_NAME_MAX ? name : null
}

export async function addCategory(
  renderedOrgId: string,
  kind: EntryKind,
  _prev: FinanceState,
  formData: FormData,
): Promise<FinanceState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'finance.edit')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!z.enum(ENTRY_KINDS).safeParse(kind).success) return refuse('generic')
  const name = categoryName(formData)
  if (!name) return refuse('categoryName')
  const { error } = await client
    .from('finance_categories')
    .insert({ organization_id: org.id, kind, name })
  return error ? dbFailure(error, org.id) : done()
}

async function updateCategory(
  write: OrgForWrite,
  id: z.ZodSafeParseResult<string>,
  changes: () => Database['public']['Tables']['finance_categories']['Update'] | null,
): Promise<FinanceState> {
  const ctx = await context(write, 'finance.edit')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!id.success) return refuse('notFound')
  const values = changes()
  if (!values) return refuse('categoryName')
  const { data, error } = await client
    .from('finance_categories')
    .update(values)
    .eq('id', id.data)
    .eq('organization_id', org.id)
    .select('id')
  if (error) return dbFailure(error, org.id)
  return data?.length === 1 ? done() : refuse('notFound')
}

export async function renameCategory(
  renderedOrgId: string,
  id: string,
  _prev: FinanceState,
  formData: FormData,
): Promise<FinanceState> {
  return updateCategory(await getOrgForWrite(renderedOrgId), z.uuid().safeParse(id), () => {
    const name = categoryName(formData)
    return name ? { name } : null
  })
}

export async function setCategoryArchived(
  renderedOrgId: string,
  id: string,
  archived: boolean,
): Promise<FinanceState> {
  return updateCategory(await getOrgForWrite(renderedOrgId), z.uuid().safeParse(id), () => ({
    archived_at: archived === true ? new Date().toISOString() : null,
  }))
}

// ---------------------------------------------------------------------------
// Menu do lançamento: voltar para pendente, contato de cobrança, recibo e resumo da venda.
// ---------------------------------------------------------------------------

/**
 * "Voltar para pendente": desfaz o recebimento ou o pagamento. A tela manda o updated_at que viu:
 * se o lançamento mudou desde então, nada é gravado. O motivo é obrigatório e o prazo é da
 * clínica (o banco confere). Quem fez, quando e por quê fica no registro de atividades.
 */
export async function reopenEntry(
  renderedOrgId: string,
  entryId: string,
  seenUpdatedAt: string,
  reason: string,
): Promise<FinanceState> {
  const ctx = await contextAny(await getOrgForWrite(renderedOrgId), [
    'finance.edit',
    'patients.finance_edit',
  ])
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!z.uuid().safeParse(entryId).success) return refuse('notFound')
  if (!INSTANT_RE.test(seenUpdatedAt)) return refuse('entryChanged')
  const why = z.string().trim().min(1).max(200).safeParse(reason)
  if (!why.success) return refuse('reasonRequired')
  const { error } = await client.rpc('reopen_entry', {
    p_org: org.id,
    p_entry_id: entryId,
    p_seen_updated_at: seenUpdatedAt,
    p_reason: why.data,
  })
  return error ? dbFailure(error, org.id) : done()
}

export type EntryContactResult =
  { ok: true; phoneE164: string; firstName: string } | { ok: false; error: string }

/**
 * O telefone para cobrar pelo WhatsApp, buscado na hora do clique (a busca fica registrada).
 * Só receita pendente de paciente com telefone; do contrário, "noContact" ou "notFound".
 */
export async function getEntryContact(
  renderedOrgId: string,
  entryId: string,
): Promise<EntryContactResult> {
  const ctx = await contextAny(await getOrgForWrite(renderedOrgId), [
    'finance.view',
    'patients.finance_view',
  ])
  if (ctx.refusal !== null) return { ok: false, error: ctx.refusal }
  const { org, client } = ctx
  if (!z.uuid().safeParse(entryId).success) return { ok: false, error: 'notFound' }
  const { data, error } = await client.rpc('finance_entry_contact', {
    p_org: org.id,
    p_entry_id: entryId,
  })
  if (error) return { ok: false, error: failureKey(error, org.id) }
  const row = contactRowSchema.safeParse(Array.isArray(data) ? data[0] : null)
  return row.success
    ? { ok: true, phoneE164: row.data.phone_e164, firstName: row.data.first_name }
    : { ok: false, error: 'noContact' }
}

export type ReceiptResult = { ok: true; receipt: Receipt } | { ok: false; error: string }

/** Os dados do recibo de uma receita paga com paciente (a emissão fica registrada). */
export async function getReceipt(renderedOrgId: string, entryId: string): Promise<ReceiptResult> {
  const ctx = await contextAny(await getOrgForWrite(renderedOrgId), [
    'finance.view',
    'patients.finance_view',
  ])
  if (ctx.refusal !== null) return { ok: false, error: ctx.refusal }
  const { org, client } = ctx
  if (!z.uuid().safeParse(entryId).success) return { ok: false, error: 'receiptUnavailable' }
  const { data, error } = await client.rpc('finance_receipt', {
    p_org: org.id,
    p_entry_id: entryId,
  })
  if (error) return { ok: false, error: failureKey(error, org.id) }
  const receipt = receiptSchema.safeParse(data)
  if (!receipt.success) {
    logError(new Error('finance: recibo com forma inesperada'), { route: 'finance', orgId: org.id })
    return { ok: false, error: 'generic' }
  }
  return { ok: true, receipt: receipt.data }
}

export type SaleSummaryResult = { ok: true; sale: SaleSummary } | { ok: false; error: string }

/** O resumo da venda ligada a um lançamento (parcelas sem valor para quem não vê o financeiro). */
export async function getSaleSummary(
  renderedOrgId: string,
  saleId: string,
): Promise<SaleSummaryResult> {
  const ctx = await contextAny(await getOrgForWrite(renderedOrgId), [
    'sales.view',
    'patients.packages_view',
  ])
  if (ctx.refusal !== null) return { ok: false, error: ctx.refusal }
  const { org, client } = ctx
  if (!z.uuid().safeParse(saleId).success) return { ok: false, error: 'notFound' }
  const { data, error } = await client.rpc('sale_summary', { p_org: org.id, p_sale_id: saleId })
  if (error) return { ok: false, error: failureKey(error, org.id) }
  if (data === null) return { ok: false, error: 'notFound' }
  const sale = saleSummarySchema.safeParse(data)
  if (!sale.success) {
    logError(new Error('finance: resumo da venda com forma inesperada'), {
      route: 'finance',
      orgId: org.id,
    })
    return { ok: false, error: 'generic' }
  }
  return { ok: true, sale: sale.data }
}
