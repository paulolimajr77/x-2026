'use server'
// A lista de motivos de falta e desmarcação da clínica (1.27): ler (para marcar a situação) e
// configurar (Configurações › Horários). Cada ação: clínica ativa (getOrgForWrite) -> permissão ->
// gravação com o contexto de auditoria. O banco confere de novo (RLS e gatilhos). Os erros são
// chaves de statusReasons.errors.*.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/supabase/types'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import { parseReason, reorder, type ReasonInput, type StatusReason } from './status-reason'

export type ReasonResult = { ok: boolean; error: string | null }

const no = (error: string): ReasonResult => ({ ok: false, error })

const done = (): ReasonResult => {
  revalidatePath('/configuracoes/horarios')
  return { ok: true, error: null }
}

type PgError = { code?: string; message: string }

function dbKey(error: PgError, orgId: string): string {
  if (error.message.includes('too_many_reasons')) return 'tooMany'
  if (error.code === '23505') return 'duplicate'
  if (error.code === '42501') return 'forbidden'
  if (error.code === '23514') return 'invalidValue'
  logError(new Error(`motivos: ${error.code ?? ''} ${error.message}`), { route: 'motivos', orgId })
  return 'generic'
}

async function context({ org, refusal }: OrgForWrite, permission: PermissionKey) {
  if (!org) return { refusal }
  const denied = { refusal: 'forbidden' as const }
  if (!(await checkPermission(permission)).allowed) return denied
  const client = await createAuditedServerClient()
  return client ? { refusal: null, org, client } : denied
}

type Row = {
  id: string
  label: string
  applies_no_show: boolean
  applies_cancelled: boolean
  active: boolean
  sort: number
}

/** Os motivos da clínica ativa, sem o de sistema. Só lê. */
export async function listStatusReasons(
  renderedOrgId: string,
): Promise<ReasonResult & { reasons: StatusReason[] }> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'agenda.view')
  if (ctx.refusal !== null) return { ...no(ctx.refusal), reasons: [] }
  const { data, error } = await ctx.client
    .from('appointment_status_reasons')
    .select('id, label, applies_no_show, applies_cancelled, active, sort')
    .eq('organization_id', ctx.org.id)
    .is('system_key', null)
    .order('sort')
    .order('label')
  if (error) return { ...no(dbKey(error, ctx.org.id)), reasons: [] }
  return {
    ok: true,
    error: null,
    reasons: (data as Row[]).map((r) => ({
      id: r.id,
      label: r.label,
      appliesNoShow: r.applies_no_show,
      appliesCancelled: r.applies_cancelled,
      active: r.active,
      sort: r.sort,
    })),
  }
}

/** Motivo novo, no fim da lista. */
export async function addStatusReason(
  renderedOrgId: string,
  input: ReasonInput,
): Promise<ReasonResult> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'clinic_settings.hours_edit')
  if (ctx.refusal !== null) return no(ctx.refusal)
  const shape = z
    .object({ label: z.string(), appliesNoShow: z.boolean(), appliesCancelled: z.boolean() })
    .safeParse(input)
  if (!shape.success) return no('invalidValue')
  const parsed = parseReason(shape.data)
  if (!parsed.ok) return no(parsed.error)
  const last = await ctx.client
    .from('appointment_status_reasons')
    .select('sort')
    .eq('organization_id', ctx.org.id)
    .is('system_key', null)
    .order('sort', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (last.error) return no(dbKey(last.error, ctx.org.id))
  const { error } = await ctx.client.from('appointment_status_reasons').insert({
    organization_id: ctx.org.id,
    label: parsed.value.label,
    applies_no_show: parsed.value.appliesNoShow,
    applies_cancelled: parsed.value.appliesCancelled,
    sort: Math.min(((last.data?.sort as number | undefined) ?? 0) + 1, 9999),
  })
  return error ? no(dbKey(error, ctx.org.id)) : done()
}

async function change(
  write: OrgForWrite,
  id: z.ZodSafeParseResult<string>,
  values: () => Database['public']['Tables']['appointment_status_reasons']['Update'] | string,
): Promise<ReasonResult> {
  const ctx = await context(write, 'clinic_settings.hours_edit')
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (!id.success) return no('invalidValue')
  const next = values()
  if (typeof next === 'string') return no(next)
  const { data, error } = await ctx.client
    .from('appointment_status_reasons')
    .update(next)
    .eq('organization_id', ctx.org.id)
    .eq('id', id.data)
    .select('id')
  if (error) return no(dbKey(error, ctx.org.id))
  return data?.length === 1 ? done() : no('forbidden')
}

export async function renameStatusReason(
  renderedOrgId: string,
  id: string,
  label: string,
): Promise<ReasonResult> {
  return change(await getOrgForWrite(renderedOrgId), z.uuid().safeParse(id), () => {
    const parsed = parseReason({ label, appliesNoShow: true, appliesCancelled: true })
    return parsed.ok ? { label: parsed.value.label } : parsed.error
  })
}

/** Em que situações o motivo aparece. */
export async function setStatusReasonApplies(
  renderedOrgId: string,
  id: string,
  noShow: boolean,
  cancelled: boolean,
): Promise<ReasonResult> {
  return change(await getOrgForWrite(renderedOrgId), z.uuid().safeParse(id), () =>
    noShow || cancelled
      ? { applies_no_show: noShow === true, applies_cancelled: cancelled === true }
      : 'noSituation',
  )
}

/** Arquivar ou reativar (a tela pede confirmação antes). */
export async function setStatusReasonActive(
  renderedOrgId: string,
  id: string,
  active: boolean,
): Promise<ReasonResult> {
  return change(await getOrgForWrite(renderedOrgId), z.uuid().safeParse(id), () => ({
    active: active === true,
  }))
}

/** Um lugar acima ou abaixo entre os motivos ativos. */
export async function moveStatusReason(
  renderedOrgId: string,
  id: string,
  direction: 'up' | 'down',
): Promise<ReasonResult> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'clinic_settings.hours_edit')
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (
    !z.object({ id: z.uuid(), direction: z.enum(['up', 'down']) }).safeParse({ id, direction })
      .success
  ) {
    return no('invalidValue')
  }
  const { data, error } = await ctx.client
    .from('appointment_status_reasons')
    .select('id, sort')
    .eq('organization_id', ctx.org.id)
    .is('system_key', null)
    .eq('active', true)
    .order('sort')
    .order('label')
  if (error) return no(dbKey(error, ctx.org.id))
  const rows = data as { id: string; sort: number }[]
  const order = reorder(
    rows.map((r) => r.id),
    id,
    direction,
  )
  // Renumera só quem mudou de lugar (e conserta números repetidos).
  for (const [index, reasonId] of order.entries()) {
    if (rows.find((r) => r.id === reasonId)?.sort === index + 1) continue
    const written = await ctx.client
      .from('appointment_status_reasons')
      .update({ sort: index + 1 })
      .eq('organization_id', ctx.org.id)
      .eq('id', reasonId)
    if (written.error) return no(dbKey(written.error, ctx.org.id))
  }
  return done()
}
