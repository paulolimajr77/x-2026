'use server'
// Ações de servidor do financeiro: lançamentos e categorias. Cada ação: confere a clínica ativa
// (getOrgForWrite; o id da tela só é comparado, nunca gravado) e a permissão, valida e grava com
// o contexto de auditoria assinado. O banco confere de novo (RLS, chaves compostas, gatilhos).
// Erro do banco vira chave de finance.errors.*; o que não é conhecido vira "generic" e vai para
// o registro de erros.
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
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
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Instante como o banco o devolve; vai de volta na consulta sem conversão (microssegundos).
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/

const refuse = (error: string, fieldErrors: Record<string, string> = {}): FinanceState => ({
  ok: false,
  error,
  fieldErrors,
})

function done(): FinanceState {
  revalidatePath(PATH)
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
]

function dbFailure(error: DbError, orgId: string): FinanceState {
  for (const [needle, key] of DB_ERRORS) if (error.message.includes(needle)) return refuse(key)
  if (error.code === '42501') return refuse('forbidden')
  if (error.code === '23503') return refuse('invalidReference')
  if (error.code === '23505') return refuse('duplicateName')
  logError(new Error(`finance: ${error.code ?? ''} ${error.message}`), { route: 'finance', orgId })
  return refuse('generic')
}

async function context(renderedOrgId: string, permission: PermissionKey) {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { refusal }
  const denied = { refusal: 'forbidden' as const }
  if (!(await checkPermission(permission)).allowed) return denied
  const client = await createAuditedServerClient()
  return client ? { refusal: null, org, client } : denied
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
  const ctx = await context(renderedOrgId, 'finance.create')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!ENTRY_KINDS.includes(kind)) return refuse('generic')

  const fields = fieldsOf(formData)
  const requestId = fields.client_request_id ?? ''
  if (!UUID_RE.test(requestId)) return refuse('invalidEntries')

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
  const ctx = await context(renderedOrgId, 'finance.edit')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!UUID_RE.test(entryId)) return refuse('notFound')
  const fields = fieldsOf(formData)
  const seen = fields.updated_at ?? ''
  if (!INSTANT_RE.test(seen)) return refuse('entryChanged')

  const found = await client
    .from('finance_entries')
    .select('kind, status, paid_at, paid_method')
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
  }

  const now = new Date()
  const read = readEntryForm(
    // A repetição não se edita: o que vier dela no formulário é descartado.
    { ...fields, recurrence: 'single' },
    { kind: current.kind, today: todayIn(org.timezone, now) },
  )
  if (!read.ok) return refuse('review', read.fieldErrors)

  const { data, error } = await client
    .from('finance_entries')
    .update(entryChanges(read.data, current, { timeZone: org.timezone, now }))
    .eq('id', entryId)
    .eq('organization_id', org.id)
    .eq('updated_at', seen)
    .select('id')
  if (error) return dbFailure(error, org.id)
  // 0 linhas, sem erro: o lançamento mudou (ou saiu) depois que a tela o leu.
  return data?.length === 1 ? done() : refuse('entryChanged')
}

export async function deleteEntry(renderedOrgId: string, entryId: string): Promise<FinanceState> {
  const ctx = await context(renderedOrgId, 'finance.delete')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!UUID_RE.test(entryId)) return refuse('notFound')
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
  const ctx = await context(renderedOrgId, 'finance.edit')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!UUID_RE.test(entryId)) return refuse('notFound')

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
  const ctx = await context(renderedOrgId, 'finance.edit')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!ENTRY_KINDS.includes(kind)) return refuse('generic')
  const name = categoryName(formData)
  if (!name) return refuse('categoryName')
  const { error } = await client
    .from('finance_categories')
    .insert({ organization_id: org.id, kind, name })
  return error ? dbFailure(error, org.id) : done()
}

async function updateCategory(
  renderedOrgId: string,
  id: string,
  changes: () => Record<string, unknown> | null,
): Promise<FinanceState> {
  const ctx = await context(renderedOrgId, 'finance.edit')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!UUID_RE.test(id)) return refuse('notFound')
  const values = changes()
  if (!values) return refuse('categoryName')
  const { data, error } = await client
    .from('finance_categories')
    .update(values)
    .eq('id', id)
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
  return updateCategory(renderedOrgId, id, () => {
    const name = categoryName(formData)
    return name ? { name } : null
  })
}

export async function setCategoryArchived(
  renderedOrgId: string,
  id: string,
  archived: boolean,
): Promise<FinanceState> {
  return updateCategory(renderedOrgId, id, () => ({
    archived_at: archived === true ? new Date().toISOString() : null,
  }))
}
