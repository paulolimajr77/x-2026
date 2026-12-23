'use server'
// Editar o atendimento (painel) e remarcar arrastando ou pelo teclado (grade da agenda).
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { isCivilDay } from '@/lib/finance/schema'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import {
  dbKey,
  canSeeMoney,
  decidePrice,
  INSTANT,
  refuse,
  revalidateAppointments,
  SAVED,
  writing,
} from './action-helpers'
import { courtesyRefused } from './charge'
import type { MoveTarget } from './grid-move'
import { heldServiceIds } from './held-services'
import { localParts } from './range'
import {
  readAppointmentEditForm,
  rescheduleSchema,
  type AppointmentState,
  type RescheduleChoice,
} from './schema'
import { loadSlotContext } from './slot-context'
import { isRefused, refuses, slotIssues, type SlotIssue } from './slots'
import { needsReason } from './status-reason'
import { toUtc } from './time'
import { clockTime } from './view'

type Current = {
  patient_id: string
  service_id: string
  professional_user_id: string
  starts_at: string
  duration_min: number
  status: string
  charge_kind: string
  sale_id: string | null
  updated_at: string
}

/**
 * Mudar a hora com a resposta de "Quem pediu?" (1.34). A pedido do paciente e fora do prazo, o banco
 * desmarca a original e cria outra; senão só move. Devolve o id da marcação que ficou no horário.
 */
function reschedule(
  client: AppSupabaseClient,
  orgId: string,
  appointmentId: string,
  to: { startsAt: string; professionalId: string; roomId: string | null; seenUpdatedAt: string },
  choice: RescheduleChoice,
) {
  return client.rpc('reschedule_appointment', {
    p_org: orgId,
    p_id: appointmentId,
    p_new_starts_at: to.startsAt,
    p_new_professional: to.professionalId,
    p_new_room: to.roomId,
    p_requested_by: choice.requestedBy,
    p_waiver_note: choice.waiverNote ?? null,
    p_expected_updated_at: to.seenUpdatedAt,
    p_reason_id: choice.reasonId ?? undefined,
  })
}

/**
 * O banco pede "Quem pediu?" para qualquer hora nova dentro do prazo, mas a resposta só serve para
 * Agendado sem trocar a situação (`canAsk`). Nos outros casos a janela não abre.
 */
function writeKey(error: { message: string; code?: string }, orgId: string, canAsk: boolean) {
  const key = dbKey(error, orgId)
  return key === 'lateRescheduleNeedsChoice' && !canAsk ? 'lateRescheduleWithStatus' : key
}

/**
 * Marcação avulsa trocando de serviço (1.42-l): serve o vendido avulso ou o que o paciente tem em
 * venda ativa com saldo (`unscheduled > 0`). Devolve a chave do erro, ou null se pode.
 */
async function serviceRefusal(
  client: AppSupabaseClient,
  orgId: string,
  patientId: string,
  serviceId: string,
): Promise<string | null> {
  const service = await client
    .from('services')
    .select('sells_single')
    .eq('id', serviceId)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (service.error) return dbKey(service.error, orgId)
  if (service.data?.sells_single) return null
  const held = await heldServiceIds(client, orgId, patientId)
  if (held.error) return dbKey(held.error, orgId)
  return held.ids.includes(serviceId) ? null : 'serviceNotAllowed'
}

/**
 * Edita o atendimento (o paciente está travado). Trocar serviço ou cobrança atualiza o lançamento
 * pendente (no banco). Só grava se o atendimento é o que a tela viu.
 */
export async function updateAppointment(
  renderedOrgId: string,
  appointmentId: string,
  _previous: AppointmentState,
  formData: FormData,
): Promise<AppointmentState> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.edit',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  const form = readAppointmentEditForm(formData, org.locale)
  if (!form.ok) return refuse('review', { fieldErrors: form.fieldErrors })
  const input = form.value
  if (!INSTANT.test(input.seenUpdatedAt)) return refuse('appointmentChanged')

  const found = await client
    .from('appointments')
    .select(
      'patient_id, service_id, professional_user_id, starts_at, duration_min, status, charge_kind, sale_id, updated_at',
    )
    .eq('id', appointmentId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (found.error) return refuse(dbKey(found.error, org.id))
  const current = found.data as Current | null
  if (!current) return refuse('appointmentNotFound')
  if (current.updated_at !== input.seenUpdatedAt) return refuse('appointmentChanged')

  const sameService = input.serviceId === current.service_id
  if (!sameService && (current.charge_kind === 'single' || input.charge === 'single')) {
    const refused = await serviceRefusal(client, org.id, current.patient_id, input.serviceId)
    if (refused === 'serviceNotAllowed') {
      return refuse('review', { fieldErrors: { service: refused } })
    }
    if (refused) return refuse(refused)
  }
  let charge: {
    charge_kind: string
    price_cents?: number | null
    sale_id: string | null
    price_note?: string | null
  }
  if (input.charge === 'keep') {
    // Continua na venda, ou continua "a definir" (1.10c).
    if ((!current.sale_id && current.charge_kind !== 'pending') || !sameService) {
      return refuse('review', { fieldErrors: { charge: 'pickCharge' } })
    }
    charge = { charge_kind: current.charge_kind, price_cents: null, sale_id: current.sale_id }
  } else if (input.charge === 'courtesy') {
    // Passar para Cortesia exige a permissão (1.32); a cortesia já gravada continua.
    const recorded = current.charge_kind === 'courtesy'
    if (
      !recorded &&
      courtesyRefused({
        wanted: true,
        recorded,
        canCourtesy: (await checkPermission('agenda.courtesy')).allowed,
      })
    ) {
      return refuse('review', { fieldErrors: { charge: 'courtesyNotAllowed' } })
    }
    charge = { charge_kind: 'courtesy', price_cents: null, sale_id: null }
  } else if (input.charge === 'pending') {
    charge = { charge_kind: 'pending', price_cents: null, sale_id: null }
  } else {
    // Campo vazio no mesmo avulso (mesmo serviço): o preço gravado fica (um preço já justificado
    // não some ao mudar a hora ou o profissional, 1.41-1). Senão vale o de tabela; diferente dele, só
    // com a permissão e a justificativa (1.32-I). O preço não é lido nem regravado (as colunas
    // não são legíveis pela API, 1.32c): fora do update, o banco mantém o gravado; avulso
    // sempre tem preço (check do banco: single = price_cents não nulo).
    const keeps = input.priceCents === null && sameService && current.charge_kind === 'single'
    if (keeps) {
      charge = { charge_kind: 'single', sale_id: null }
    } else {
      const decided = await decidePrice(client, org.id, {
        serviceId: input.serviceId,
        sent: input.priceCents,
        note: input.priceNote,
        seeMoney: await canSeeMoney(),
      })
      if (!decided.ok) return decided.refusal
      charge = { charge_kind: 'single', sale_id: null, ...decided.value }
    }
  }

  // Trocar para Falta ou Desmarcado pede o motivo; sem trocar, o que está gravado fica.
  const statusChanged = input.status !== current.status
  // Aguardando pagamento é do banco: a tela não manda uma marcação para lá (1.35).
  if (statusChanged && input.status === 'pending_payment') return refuse('invalidStatus')
  if (statusChanged && needsReason(input.status) && !input.statusReasonId) {
    return refuse('review', { fieldErrors: { reason: 'pickReason' } })
  }

  // Dia e hora iguais: fica o mesmo instante (na hora repetida do horário de verão, recalcular
  // poderia mover o atendimento sem ninguém pedir).
  const local = localParts(new Date(current.starts_at), org.timezone)
  const moved = input.date !== local.day || input.time !== clockTime(local.minutes)
  let startsAt = current.starts_at
  if (moved) {
    try {
      startsAt = toUtc(input.date, input.time, org.timezone).toISOString()
    } catch {
      return refuse('review', { fieldErrors: { time: 'invalidLocalTime' } })
    }
  }

  // Só hora, duração ou profissional novos se recusam; atendimento antigo continua editável (1.48).
  const timeChanged =
    moved ||
    input.durationMin !== current.duration_min ||
    input.professionalId !== current.professional_user_id
  if ((timeChanged || !sameService) && input.status !== 'cancelled') {
    const loaded = await loadSlotContext(client, org, {
      serviceId: input.serviceId,
      professionalIds: [input.professionalId],
      starts: [new Date(startsAt)],
      excludeAppointmentId: appointmentId,
    })
    if (!loaded.ok) {
      return refuse(loaded.error ? dbKey(loaded.error, org.id) : 'invalidReference')
    }
    const found = slotIssues(
      {
        startsAt: new Date(startsAt),
        durationMin: input.durationMin,
        professionalId: input.professionalId,
        serviceId: input.serviceId,
      },
      loaded.context,
    )
    const issues = timeChanged ? found : found.filter((issue) => !isRefused(issue))
    if (issues.length > 0 && (refuses(issues) || !input.confirmIssues)) {
      return refuse(null, { issues })
    }
  }

  // Com "Quem pediu?" respondido, a hora muda pela função do banco; o resto da edição vai para a
  // marcação que ficou no horário novo.
  let targetId = appointmentId
  const canAsk = current.status === 'scheduled' && !statusChanged
  const requestedBy = moved && canAsk ? input.requestedBy : undefined
  if (requestedBy) {
    const result = await reschedule(
      client,
      org.id,
      appointmentId,
      { ...input, startsAt },
      { requestedBy, waiverNote: input.waiverNote, reasonId: input.rescheduleReasonId },
    )
    if (result.error) return refuse(dbKey(result.error, org.id))
    targetId = result.data
    // shortcut: o banco confere a hora nova com a duração antiga (o RPC não leva duração); encurtar e
    // mover para o fim do expediente de uma vez é recusado. Levar a duração no RPC se acontecer.
    // shortcut: duas gravações; se a de baixo falhar, a hora já mudou. Juntar no banco se acontecer.
    revalidateAppointments()
  }

  const update = client
    .from('appointments')
    .update({
      service_id: input.serviceId,
      room_id: input.roomId,
      professional_user_id: input.professionalId,
      starts_at: startsAt,
      duration_min: input.durationMin,
      ...charge,
      sales_owner_user_id: input.salesOwnerId,
      notes: input.notes,
      ...(statusChanged
        ? {
            status: input.status,
            status_reason_id: input.statusReasonId,
            status_reason: input.statusNote,
          }
        : {}),
      ...(statusChanged && input.status === 'cancelled'
        ? {
            cancel_requested_by: input.requestedBy ?? null,
            late_cancel_waiver_note: input.waiverNote ?? null,
          }
        : {}),
    })
    .eq('id', targetId)
    .eq('organization_id', org.id)
  // Depois de remarcar, o updated_at que a tela viu já ficou para trás (a função o conferiu).
  const { data, error } = await (
    requestedBy ? update : update.eq('updated_at', input.seenUpdatedAt)
  ).select('id')
  if (error) return refuse(writeKey(error, org.id, canAsk))
  if (data?.length !== 1) return refuse('appointmentChanged')
  revalidateAppointments()
  return SAVED
}

export type MoveInput = MoveTarget & {
  /** O updated_at que a grade mostrava. */
  seenUpdatedAt: string
  confirmIssues: boolean
  /** A resposta de "Quem pediu?", depois de a ação devolver lateRescheduleNeedsChoice (1.34). */
  reschedule?: RescheduleChoice
}

export type MoveResult = { ok: boolean; error: string | null; issues: SlotIssue[] }

const moveSchema = z.object({
  date: z.string().refine(isCivilDay),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  professionalId: z.uuid().nullable(),
  roomId: z.uuid().nullable(),
  seenUpdatedAt: z.string().regex(INSTANT),
  confirmIssues: z.boolean(),
  reschedule: rescheduleSchema.optional(),
})

/**
 * Remarcar arrastando ou pelo teclado: muda só o início, o profissional ou a sala. A cobrança não
 * é tocada (trocar profissional ou horário não mexe no preço, 1.41-1). Mesmas travas da edição:
 * updated_at que a tela viu, avisos do horário e o banco.
 */
export async function moveAppointment(
  renderedOrgId: string,
  appointmentId: string,
  target: MoveInput,
): Promise<MoveResult> {
  const stop = (error: string | null, issues: SlotIssue[] = []): MoveResult => ({
    ok: false,
    error,
    issues,
  })
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.edit',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return stop(ctx.refusal)
  const { org, client } = ctx
  const parsed = moveSchema.safeParse(target)
  if (!parsed.success) return stop('invalidValue')
  const input = parsed.data

  const found = await client
    .from('appointments')
    .select(
      'service_id, professional_user_id, room_id, starts_at, duration_min, status, charge_kind, updated_at',
    )
    .eq('id', appointmentId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (found.error) return stop(dbKey(found.error, org.id))
  const current = found.data as (Current & { room_id: string | null }) | null
  if (!current) return stop('appointmentNotFound')
  if (current.updated_at !== input.seenUpdatedAt) return stop('appointmentChanged')

  const local = localParts(new Date(current.starts_at), org.timezone)
  const moved = input.date !== local.day || input.time !== clockTime(local.minutes)
  let startsAt = new Date(current.starts_at)
  if (moved) {
    try {
      startsAt = toUtc(input.date, input.time, org.timezone)
    } catch {
      return stop('invalidLocalTime')
    }
  }
  const professionalId = input.professionalId ?? current.professional_user_id
  const swapped = professionalId !== current.professional_user_id
  const changes = {
    ...(moved ? { starts_at: startsAt.toISOString() } : {}),
    ...(swapped ? { professional_user_id: professionalId } : {}),
    ...(input.roomId && input.roomId !== current.room_id ? { room_id: input.roomId } : {}),
  }
  if (Object.keys(changes).length === 0) return { ok: true, error: null, issues: [] }
  // Realizado não se arrasta: mover levaria o vencimento da cobrança junto (decisão 8, 1.44).
  if (current.status === 'done') return stop('doneNotMovable')

  if ((moved || swapped) && current.status !== 'cancelled') {
    const loaded = await loadSlotContext(client, org, {
      serviceId: current.service_id,
      professionalIds: [professionalId],
      starts: [startsAt],
      excludeAppointmentId: appointmentId,
    })
    if (!loaded.ok) {
      return stop(loaded.error ? dbKey(loaded.error, org.id) : 'invalidReference')
    }
    const issues = slotIssues(
      {
        startsAt,
        durationMin: current.duration_min,
        professionalId,
        serviceId: current.service_id,
      },
      loaded.context,
    )
    if (issues.length > 0 && (refuses(issues) || !input.confirmIssues)) return stop(null, issues)
  }

  if (input.reschedule && moved && current.status === 'scheduled') {
    const result = await reschedule(
      client,
      org.id,
      appointmentId,
      {
        startsAt: startsAt.toISOString(),
        professionalId,
        roomId: input.roomId,
        seenUpdatedAt: input.seenUpdatedAt,
      },
      input.reschedule,
    )
    if (result.error) return stop(dbKey(result.error, org.id))
    revalidateAppointments()
    return { ok: true, error: null, issues: [] }
  }

  const { data, error } = await client
    .from('appointments')
    .update(changes)
    .eq('id', appointmentId)
    .eq('organization_id', org.id)
    .eq('updated_at', input.seenUpdatedAt)
    .select('id')
  if (error) return stop(writeKey(error, org.id, current.status === 'scheduled'))
  if (data?.length !== 1) return stop('appointmentChanged')
  revalidateAppointments()
  return { ok: true, error: null, issues: [] }
}
