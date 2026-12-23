'use server'
// Marcações em lote (1.42-h a 1.42-k): desmarcar, excluir ou mudar hora/profissional/sala de várias de
// uma vez. Quem decide "tudo ou nada" e as regras é o banco (public.bulk_update_appointments); aqui
// só se valida a entrada, se confere a permissão e se monta a lista a partir do banco.
import { z } from 'zod'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { dbKey, done, INSTANT, no, writing, type PanelResult } from './action-helpers'
import { localParts } from './range'
import { loadSlotContext } from './slot-context'
import { refuses, slotIssues } from './slots'
import { cleanNote } from './status-reason'
import { toUtc } from './time'

const MAX_ITEMS = 1000
const PERMISSION = {
  cancel: 'agenda.change_status',
  delete: 'agenda.delete',
  shift: 'agenda.edit',
} as const

type Item = { id: string; seenUpdatedAt: string }
type Lot = {
  action: keyof typeof PERMISSION
  items: Item[]
  reasonId?: string | null
  note?: string | null
  time?: string | null
  professionalId?: string | null
  roomId?: string | null
}

const shiftFields = {
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullish(),
  professionalId: z.uuid().nullish(),
  roomId: z.uuid().nullish(),
}
const hasShift = (v: {
  time?: string | null
  professionalId?: string | null
  roomId?: string | null
}) => Boolean(v.time || v.professionalId || v.roomId)

const lotSchema = z
  .object({
    action: z.enum(['cancel', 'delete', 'shift']),
    items: z.array(z.object({ id: z.uuid(), seenUpdatedAt: z.string() })).min(1),
    reasonId: z.string().nullish(),
    note: z.string().nullish(),
    ...shiftFields,
  })
  .refine((v) => v.action !== 'shift' || hasShift(v))

/** Chama a função do banco; o que a ação não usa vai nulo. */
async function callBulk(client: AppSupabaseClient, orgId: string, lot: Lot): Promise<PanelResult> {
  if (lot.items.length > MAX_ITEMS) return no('tooManyItems')
  if (lot.items.some((item) => !INSTANT.test(item.seenUpdatedAt))) return no('appointmentChanged')
  let reasonId: string | null = null
  let note: string | null = null
  if (lot.action === 'cancel') {
    if (!lot.reasonId) return no('reasonRequired')
    if (!z.uuid().safeParse(lot.reasonId).success) return no('reasonInvalid')
    const cleaned = cleanNote(lot.note ?? '')
    if (cleaned === undefined) return no('invalidValue')
    reasonId = lot.reasonId
    note = cleaned
  }
  const shift = lot.action === 'shift'
  const { error } = await client.rpc('bulk_update_appointments', {
    p_org: orgId,
    p_items: lot.items.map((item) => ({ id: item.id, seen_updated_at: item.seenUpdatedAt })),
    p_action: lot.action,
    p_reason_id: reasonId ?? undefined,
    p_reason_note: note ?? undefined,
    p_time: shift ? (lot.time ?? undefined) : undefined,
    p_professional: shift ? (lot.professionalId ?? undefined) : undefined,
    p_room: shift ? (lot.roomId ?? undefined) : undefined,
  })
  if (error) return no(dbKey(error, orgId))
  return done()
}

/** Desmarcar, excluir ou trocar hora/profissional/sala de uma lista de marcações (ficha, 1.42-j). */
export async function bulkUpdateAppointments(
  renderedOrgId: string,
  input: unknown,
): Promise<PanelResult> {
  const write = await getOrgForWrite(renderedOrgId)
  if (write.refusal !== null) return no(write.refusal)
  const parsed = lotSchema.safeParse(input)
  if (!parsed.success) return no('invalidValue')
  const lot = parsed.data
  const ctx = await writing(write, PERMISSION[lot.action], true)
  if (ctx.refusal !== null) return no(ctx.refusal)
  return callBulk(ctx.client, ctx.org.id, lot)
}

type Found = {
  id: string
  sale_id: string | null
  status: string
  starts_at: string
  ends_at: string
  service_id: string
  professional_user_id: string
  updated_at: string
}

/** A marcação clicada e as Agendadas da mesma venda a partir dela (inclusive ela), do banco. */
async function readFollowing(
  client: AppSupabaseClient,
  orgId: string,
  appointmentId: string,
): Promise<{ error: string | null; current: Found | null; rows: Found[] }> {
  const found = await client
    .from('appointments')
    .select('id, sale_id, status, starts_at, ends_at, service_id, professional_user_id, updated_at')
    .eq('organization_id', orgId)
    .eq('id', appointmentId)
    .maybeSingle()
  if (found.error) return { error: dbKey(found.error, orgId), current: null, rows: [] }
  // Cast: o select é uma lista de colunas escrita à mão; `Found` repete essa lista (o tipo gerado traz mais colunas anuláveis).
  const current = found.data as Found | null
  if (!current) return { error: 'appointmentNotFound', current, rows: [] }
  if (!current.sale_id) return { error: 'notInSale', current, rows: [] }
  const list = await client
    .from('appointments')
    .select('id, sale_id, status, starts_at, ends_at, service_id, professional_user_id, updated_at')
    .eq('organization_id', orgId)
    .eq('sale_id', current.sale_id)
    .eq('status', 'scheduled')
    .gte('starts_at', current.starts_at)
    .order('starts_at', { ascending: true })
    .limit(MAX_ITEMS + 1)
  if (list.error) return { error: dbKey(list.error, orgId), current, rows: [] }
  // Cast: o select é por lista de colunas em texto, então o tipo gerado não infere a linha; Found é o mesmo formato.
  return { error: null, current, rows: (list.data ?? []) as Found[] }
}

/** Para a janela "Desmarcar 48 marcações, de 15/01/2027 a 28/12/2027?" (datas no fuso da clínica). */
export async function getFollowingAppointments(
  renderedOrgId: string,
  appointmentId: string,
): Promise<{ ok: boolean; error: string | null; count: number; from: string; to: string }> {
  const none = (error: string) => ({ ok: false, error, count: 0, from: '', to: '' })
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.view',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return none(ctx.refusal)
  const read = await readFollowing(ctx.client, ctx.org.id, appointmentId)
  if (read.error !== null) return none(read.error)
  const { rows } = read
  const day = (at: string) => localParts(new Date(at), ctx.org.timezone).day
  const first = rows[0]
  const last = rows[rows.length - 1]
  if (!first || !last) return { ok: true, error: null, count: 0, from: '', to: '' }
  return {
    ok: true,
    error: null,
    count: rows.length,
    from: day(first.starts_at),
    to: day(last.starts_at),
  }
}

/** Confere a versão que a tela viu e que a marcação está Agendada; devolve a lista a mandar ao banco. */
async function followingLot(
  client: AppSupabaseClient,
  orgId: string,
  appointmentId: string,
  seenUpdatedAt: string,
) {
  if (!INSTANT.test(seenUpdatedAt)) return { error: 'appointmentChanged' }
  const read = await readFollowing(client, orgId, appointmentId)
  if (read.current === null) return { error: read.error ?? 'appointmentNotFound' }
  if (read.current.updated_at !== seenUpdatedAt) return { error: 'appointmentChanged' }
  if (read.error !== null) return { error: read.error }
  if (read.current.status !== 'scheduled') return { error: 'bulkNotScheduled' }
  return {
    error: null,
    items: read.rows.map((row) => ({ id: row.id, seenUpdatedAt: row.updated_at })),
  }
}

const reasonSchema = z.object({ reasonId: z.string().nullish(), note: z.string().nullish() })
const shiftSchema = z.object(shiftFields).refine(hasShift)

/** "Desmarcar esta e as seguintes" (mesma venda, Agendadas, a partir da marcação). */
export async function cancelFollowingAppointments(
  renderedOrgId: string,
  appointmentId: string,
  seenUpdatedAt: string,
  reason: { reasonId?: string | null; note?: string | null },
): Promise<PanelResult> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.change_status',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  const parsed = reasonSchema.safeParse(reason)
  if (!parsed.success) return no('invalidValue')
  if (!parsed.data.reasonId) return no('reasonRequired')
  const lot = await followingLot(ctx.client, ctx.org.id, appointmentId, seenUpdatedAt)
  if (lot.error !== null) return no(lot.error)
  return callBulk(ctx.client, ctx.org.id, { action: 'cancel', items: lot.items, ...parsed.data })
}

/** "Mudar hora ou profissional desta e das seguintes". */
export async function shiftFollowingAppointments(
  renderedOrgId: string,
  appointmentId: string,
  seenUpdatedAt: string,
  change: { time?: string | null; professionalId?: string | null; roomId?: string | null },
): Promise<PanelResult> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.edit',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  const parsed = shiftSchema.safeParse(change)
  if (!parsed.success) return no('invalidValue')
  const lot = await followingLot(ctx.client, ctx.org.id, appointmentId, seenUpdatedAt)
  if (lot.error !== null) return no(lot.error)
  return callBulk(ctx.client, ctx.org.id, { action: 'shift', items: lot.items, ...parsed.data })
}

/**
 * Janela "Mudar desta e das seguintes": as datas que não cabem (recusa, nenhuma muda) e quantas só
 * têm aviso (feriado, profissional ocupado).
 */
export async function checkFollowingShift(
  renderedOrgId: string,
  appointmentId: string,
  change: { time?: string | null; professionalId?: string | null },
): Promise<{ ok: boolean; error: string | null; busy: number; refused: string[] }> {
  const none = (error: string) => ({ ok: false, error, busy: 0, refused: [] })
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.edit',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return none(ctx.refusal)
  const parsed = shiftSchema.safeParse(change)
  if (!parsed.success) return none('invalidValue')
  const { time, professionalId } = parsed.data
  const read = await readFollowing(ctx.client, ctx.org.id, appointmentId)
  if (read.error !== null) return none(read.error)
  const first = read.rows[0]
  if (!first) return { ok: true, error: null, busy: 0, refused: [] }
  const tz = ctx.org.timezone
  const starts = read.rows.map((row) =>
    time ? toUtc(localParts(new Date(row.starts_at), tz).day, time, tz) : new Date(row.starts_at),
  )
  // shortcut: o contexto vem do serviço da primeira marcação, serve para venda de um serviço só.
  const loaded = await loadSlotContext(ctx.client, ctx.org, {
    serviceId: first.service_id,
    professionalIds: professionalId
      ? [professionalId]
      : read.rows.map((r) => r.professional_user_id),
    starts,
    excludeAppointmentId: read.rows.map((row) => row.id),
  })
  if (!loaded.ok) return none(loaded.error ? dbKey(loaded.error, ctx.org.id) : 'invalidReference')
  let busy = 0
  const refused: string[] = []
  read.rows.forEach((row, index) => {
    const person = professionalId ?? row.professional_user_id
    const issues = slotIssues(
      {
        startsAt: starts[index],
        durationMin: (Date.parse(row.ends_at) - Date.parse(row.starts_at)) / 60_000,
        professionalId: person,
        serviceId: row.service_id,
      },
      loaded.context,
    )
    // Marcação que não muda de hora nem de profissional não é conferida pelo banco: só avisa.
    const changes =
      starts[index].getTime() !== Date.parse(row.starts_at) || person !== row.professional_user_id
    if (changes && refuses(issues)) refused.push(localParts(starts[index], tz).day)
    else if (issues.length > 0) busy++
  })
  return { ok: true, error: null, busy, refused }
}

/** As Agendadas futuras da venda, lidas do banco. */
async function readSaleFuture(client: AppSupabaseClient, orgId: string, saleId: string) {
  const { data, error } = await client
    .from('appointments')
    .select('id, updated_at')
    .eq('organization_id', orgId)
    .eq('sale_id', saleId)
    .eq('status', 'scheduled')
    .gt('starts_at', new Date().toISOString())
    .order('starts_at', { ascending: true })
    .limit(MAX_ITEMS + 1)
  if (error) return { error: dbKey(error, orgId) }
  return { error: null, rows: data ?? [] }
}

/** "Tirar as marcações futuras (N)": quantas, para a janela. Vale agenda.delete (não sales.cancel). */
export async function getSaleFutureAppointments(
  renderedOrgId: string,
  saleId: string,
): Promise<{ ok: boolean; error: string | null; count: number }> {
  const ctx = await writing(await getOrgForWrite(renderedOrgId), 'agenda.delete', true)
  if (ctx.refusal !== null) return { ok: false, error: ctx.refusal, count: 0 }
  if (!z.uuid().safeParse(saleId).success) return { ok: false, error: 'saleUnavailable', count: 0 }
  const read = await readSaleFuture(ctx.client, ctx.org.id, saleId)
  if (read.error !== null) return { ok: false, error: read.error, count: 0 }
  return { ok: true, error: null, count: read.rows.length }
}

/** Exclui as Agendadas futuras da venda (as sessões voltam ao saldo; a cobrança não muda). */
export async function removeSaleFutureAppointments(
  renderedOrgId: string,
  saleId: string,
): Promise<{ ok: boolean; error: string | null; removed: number }> {
  const ctx = await writing(await getOrgForWrite(renderedOrgId), 'agenda.delete', true)
  if (ctx.refusal !== null) return { ok: false, error: ctx.refusal, removed: 0 }
  if (!z.uuid().safeParse(saleId).success)
    return { ok: false, error: 'saleUnavailable', removed: 0 }
  const read = await readSaleFuture(ctx.client, ctx.org.id, saleId)
  if (read.error !== null) return { ok: false, error: read.error, removed: 0 }
  if (read.rows.length === 0) return { ok: true, error: null, removed: 0 }
  const items = read.rows.map((row) => ({ id: row.id, seenUpdatedAt: row.updated_at }))
  const result = await callBulk(ctx.client, ctx.org.id, { action: 'delete', items })
  return { ...result, removed: result.ok ? items.length : 0 }
}
