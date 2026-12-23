'use server'
// Agendar (doc 12 §15b): confere a clínica ativa e agenda.create, valida, avisa sobre o horário e
// grava pelo public.create_appointment, que não cria dois atendimentos para o mesmo pedido. A
// cobrança escolhida é conferida no servidor e o lançamento nasce no banco. Erro do banco vira
// chave de agenda.schedule.errors.*; o desconhecido vira "generic" e vai para o registro de erros.
import { z } from 'zod'
import { defaultSalesOwner } from '@/lib/authorship'
import { checkPermission } from '@/lib/auth/guards'
import { isCivilDay } from '@/lib/finance/schema'
import {
  createAuditedServerClient,
  createSupabaseServerClient,
  getSessionUser,
} from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import {
  allowed,
  dbKey,
  canSeeMoney,
  decidePrice,
  refuse,
  revalidateAppointments,
  SAVED,
  type ChargeRow,
} from './action-helpers'
import { courtesyRefused, type ChargeOption } from './charge'
import { DURATION_MAX, DURATION_MIN, readAppointmentForm, type AppointmentState } from './schema'
import { loadSlotContext } from './slot-context'
import { refuses, slotIssues } from './slots'
import { toUtc } from './time'

/** Agenda o atendimento com a cobrança escolhida. Com avisos no horário, devolve-os sem gravar. */
export async function createAppointment(
  renderedOrgId: string,
  _previous: AppointmentState,
  formData: FormData,
): Promise<AppointmentState> {
  const ctx = await allowed(await getOrgForWrite(renderedOrgId), 'agenda.create')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org } = ctx
  const client = await createAuditedServerClient()
  if (!client) return refuse('forbidden')

  // Os campos o readAppointmentForm valida (zod); aqui, que o envio é mesmo um formulário.
  if (!z.instanceof(FormData).safeParse(formData).success) return refuse('review')
  const form = readAppointmentForm(formData, org.locale)
  if (!form.ok) return refuse('review', { fieldErrors: form.fieldErrors })
  const input = form.value
  let startsAt: Date
  try {
    startsAt = toUtc(input.date, input.time, org.timezone)
  } catch {
    return refuse('review', { fieldErrors: { time: 'invalidLocalTime' } })
  }

  // Cortesia só com "Marcar atendimento como cortesia" (1.32); o banco confere de novo.
  if (
    input.chargeKind === 'courtesy' &&
    courtesyRefused({
      wanted: true,
      recorded: false,
      canCourtesy: (await checkPermission('agenda.courtesy')).allowed,
    })
  ) {
    return refuse('review', { fieldErrors: { charge: 'courtesyNotAllowed' } })
  }

  // "Marcar sem pagamento" (1.35): só com a permissão; o banco confere de novo e grava quem usou.
  if (input.withoutPaymentNote && !(await checkPermission('agenda.book_without_payment')).allowed) {
    return refuse('review', {
      fieldErrors: { without_payment_note: 'bookWithoutPaymentNotAllowed' },
    })
  }

  // Pedido que já gravou (clique repetido): não avisa do próprio atendimento nem grava outro.
  const previous = await client
    .from('appointments')
    .select('id')
    .eq('organization_id', org.id)
    .eq('client_request_id', input.clientRequestId)
    .maybeSingle()
  if (previous.error) return refuse(dbKey(previous.error, org.id))
  if (previous.data) return SAVED

  // Pré-marcação vencida libera o horário antes de avisar do horário e de marcar (1.35).
  const expired = await client.rpc('expire_payment_holds_for', { p_org: org.id })
  if (expired.error) return refuse(dbKey(expired.error, org.id))

  // Confirmar só vale para aviso: o horário é sempre lido de novo (1.48).
  const loaded = await loadSlotContext(client, org, {
    serviceId: input.serviceId,
    professionalIds: [input.professionalId],
    starts: [startsAt],
  })
  if (!loaded.ok) {
    return refuse(loaded.error ? dbKey(loaded.error, org.id) : 'invalidReference')
  }
  const issues = slotIssues(
    {
      startsAt,
      durationMin: input.durationMin,
      professionalId: input.professionalId,
      serviceId: input.serviceId,
    },
    loaded.context,
  )
  if (issues.length > 0 && (refuses(issues) || !input.confirmIssues)) {
    return refuse(null, { issues })
  }

  // Sem venda ligada, o responsável é o pedido ou quem está logado (1.46).
  const currentUserId = (await getSessionUser())?.id ?? null
  let saleOwnerId: string | null = null
  if (input.saleId) {
    const { data, error } = await client.rpc('charge_options', {
      p_org: org.id,
      p_patient_id: input.patientId,
      p_service_id: input.serviceId,
      p_day: input.date,
    })
    if (error) return refuse(dbKey(error, org.id))
    const sale = (data as ChargeRow[]).find(
      (row) => row.sale_id === input.saleId && row.kind === input.chargeKind,
    )
    if (!sale) return refuse('saleUnavailable')
    // Atendimento de pacote leva o responsável da venda, como os marcados na própria venda.
    saleOwnerId = sale.sales_owner_user_id
  }
  const salesOwner = defaultSalesOwner({
    hasSale: !!input.saleId,
    saleOwnerId,
    requested: input.salesOwnerId,
    currentUserId,
  })

  // Avulso: o preço é o de tabela; diferente só com a permissão e a justificativa (1.32-I).
  let price: { price_cents: number | null; price_note: string | null } = {
    price_cents: null,
    price_note: null,
  }
  if (input.chargeKind === 'single') {
    const decided = await decidePrice(client, org.id, {
      serviceId: input.serviceId,
      sent: input.priceCents,
      note: input.priceNote,
      seeMoney: await canSeeMoney(),
    })
    if (!decided.ok) return decided.refusal
    price = decided.value
  }

  const { error } = await client.rpc('create_appointment', {
    p_org: org.id,
    p_appointment: {
      client_request_id: input.clientRequestId,
      patient_id: input.patientId,
      service_id: input.serviceId,
      room_id: input.roomId,
      professional_user_id: input.professionalId,
      starts_at: startsAt.toISOString(),
      duration_min: input.durationMin,
      status: input.initialStatus,
      status_reason_id: input.statusReasonId,
      status_reason: input.statusNote,
      charge_kind: input.chargeKind,
      ...price,
      sale_id: input.saleId,
      sales_owner_user_id: salesOwner,
      notes: input.notes,
      // A situação inicial é do banco; estes dois só entram quando a tela os pediu (1.35).
      ...(input.paidNowMethod ? { paid_now_method: input.paidNowMethod } : {}),
      ...(input.withoutPaymentNote ? { without_payment_note: input.withoutPaymentNote } : {}),
    },
  })
  if (error) {
    // Pedido já gravado que quem cria não consegue ler de volta.
    if (error.code === '23505' && error.message.includes('appointments_client_request_unique')) {
      return SAVED
    }
    return refuse(dbKey(error, org.id))
  }

  revalidateAppointments()
  return SAVED
}

export type ChargeChoice = ChargeOption & {
  /** A venda tem responsável (quem recebe a comissão de venda). */
  hasOwner: boolean
}

/** As vendas do paciente que podem cobrir o atendimento do serviço no dia. Só lê. */
export async function getChargeOptions(
  renderedOrgId: string,
  input: { patientId: string; serviceId: string; date: string },
): Promise<{ ok: boolean; error: string | null; options: ChargeChoice[] }> {
  const none = (error: string) => ({ ok: false, error, options: [] })
  const ctx = await allowed(await getOrgForWrite(renderedOrgId), 'agenda.create')
  if (ctx.refusal !== null) return none(ctx.refusal)
  const parsed = z
    .object({ patientId: z.uuid(), serviceId: z.uuid(), date: z.string().refine(isCivilDay) })
    .safeParse(input)
  if (!parsed.success) return none('invalidValue')
  const client = await createSupabaseServerClient()
  if (!client) return none('forbidden')
  const { data, error } = await client.rpc('charge_options', {
    p_org: ctx.org.id,
    p_patient_id: parsed.data.patientId,
    p_service_id: parsed.data.serviceId,
    p_day: parsed.data.date,
  })
  if (error) return none(dbKey(error, ctx.org.id))
  return {
    ok: true,
    error: null,
    options: (data as ChargeRow[]).map((row) => ({
      saleId: row.sale_id,
      kind: row.kind,
      quantity: row.quantity,
      remaining: row.remaining,
      unscheduled: row.unscheduled,
      validUntil: row.valid_until,
      periodEnd: row.period_end,
      soldOn: row.sold_on,
      hasOwner: row.sales_owner_user_id !== null,
    })),
  }
}

export type RoomUse = { roomId: string; used: number; capacity: number | null }

/** Quantos atendimentos há em cada sala no horário escolhido. Só lê. */
export async function getRoomOccupancy(
  renderedOrgId: string,
  input: { date: string; time: string; durationMin: number },
): Promise<{ ok: boolean; error: string | null; rooms: RoomUse[] }> {
  const none = (error: string) => ({ ok: false, error, rooms: [] })
  const ctx = await allowed(await getOrgForWrite(renderedOrgId), 'agenda.view')
  if (ctx.refusal !== null) return none(ctx.refusal)
  const parsed = z
    .object({
      date: z.string(),
      time: z.string(),
      durationMin: z.number().int().min(DURATION_MIN).max(DURATION_MAX),
    })
    .safeParse(input)
  if (!parsed.success) return none('invalidValue')
  const duration = parsed.data.durationMin
  let starts: Date
  try {
    starts = toUtc(parsed.data.date, parsed.data.time, ctx.org.timezone)
  } catch {
    return none('invalidValue')
  }
  const client = await createSupabaseServerClient()
  if (!client) return none('forbidden')
  const { data, error } = await client.rpc('room_occupancy', {
    p_org: ctx.org.id,
    p_starts: starts.toISOString(),
    p_ends: new Date(starts.getTime() + duration * 60_000).toISOString(),
  })
  if (error) return none(dbKey(error, ctx.org.id))
  return {
    ok: true,
    error: null,
    rooms: (data as { room_id: string; used: number; capacity: number | null }[]).map((r) => ({
      roomId: r.room_id,
      used: r.used,
      capacity: r.capacity,
    })),
  }
}
