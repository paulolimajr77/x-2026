'use server'
// Ações de servidor da agenda.
//
// Agendar (doc 12 §15b): confere a clínica ativa e agenda.create, valida, avisa sobre o horário e
// grava pelo public.create_appointment, que não cria dois atendimentos para o mesmo pedido. A
// cobrança escolhida é conferida no servidor e o lançamento nasce no banco. Erro do banco vira
// chave de agenda.schedule.errors.*; o desconhecido vira "generic" e vai para o registro de erros.
//
// "Usar esta visão como padrão" grava no vínculo da própria pessoa com a clínica
// (public.set_my_membership_prefs, a mesma função de Meu perfil). A clínica vem de
// getOrgForWrite() (a ativa; o id da tela só é comparado) e a pessoa é a da sessão. Não há chave
// de permissão: vale para todo membro ativo, e o banco confere.
import { revalidatePath } from 'next/cache'
import { checkPermission } from '@/lib/auth/guards'
import { isCivilDay } from '@/lib/finance/schema'
import { logError } from '@/lib/observability/log-error'
import {
  createAuditedServerClient,
  createSupabaseServerClient,
  getSessionUser,
} from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import type { ChargeOption } from './charge'
import { DURATION_MAX, DURATION_MIN, readAppointmentForm, type AppointmentState } from './schema'
import { loadSlotContext } from './slot-context'
import { slotIssues } from './slots'
import { toUtc } from './time'
import { isAgendaView } from './view'

export type AgendaActionError =
  'accountChanged' | 'clinicChanged' | 'forbidden' | 'invalidValue' | 'generic'

export type AgendaActionResult = { error: AgendaActionError | null }

export async function setDefaultAgendaView(
  renderedOrgId: string,
  renderedUserId: string,
  view: string,
): Promise<AgendaActionResult> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { error: refusal }
  const user = await getSessionUser()
  if (!user || user.id !== renderedUserId) return { error: 'accountChanged' }
  if (!isAgendaView(view)) return { error: 'invalidValue' }

  const client = await createAuditedServerClient()
  if (!client) return { error: 'forbidden' }
  const { error } = await client.rpc('set_my_membership_prefs', {
    p_org: org.id,
    p_agenda_color: null,
    p_agenda_default_view: view,
  })
  if (error) {
    logError(new Error(`Agenda: visão padrão: ${error.message}`), { route: 'setDefaultAgendaView' })
    return { error: 'generic' }
  }
  revalidatePath('/agenda')
  revalidatePath('/configuracoes/meu-perfil')
  return { error: null }
}

type DbError = { message: string; code?: string }

// Mensagem do banco -> chave de agenda.schedule.errors.*
const DB_ERRORS: [needle: string, key: string][] = [
  ['room_full', 'roomFull'],
  ['sale_exhausted', 'saleExhausted'],
  ['sale_expired', 'saleExpired'],
  ['sale_out_of_period', 'saleOutOfPeriod'],
  ['sale_cancelled', 'saleCancelled'],
  ['sale_patient_mismatch', 'saleUnavailable'],
  ['sale_service_mismatch', 'saleUnavailable'],
  ['sale_charge_mismatch', 'saleUnavailable'],
  ['invalid_professional', 'invalidProfessional'],
  ['invalid_sales_owner', 'invalidOwner'],
  ['status_via_record', 'statusViaRecord'],
]

function dbKey(error: DbError, orgId: string): string {
  for (const [needle, key] of DB_ERRORS) if (error.message.includes(needle)) return key
  if (error.code === '42501') return 'forbidden'
  if (error.code === '23503') return 'invalidReference'
  logError(new Error(`agenda: ${error.code ?? ''} ${error.message}`), { route: 'agenda', orgId })
  return 'generic'
}

const refuse = (error: string | null, extra: Partial<AppointmentState> = {}): AppointmentState => ({
  ok: false,
  error,
  fieldErrors: {},
  issues: [],
  ...extra,
})

const SAVED: AppointmentState = { ok: true, error: null, fieldErrors: {}, issues: [] }

/** Clínica ativa (o id da tela só é comparado) e permissão. */
async function allowed(renderedOrgId: string, permission: 'agenda.create' | 'agenda.view') {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { refusal }
  if (!(await checkPermission(permission)).allowed) return { refusal: 'forbidden' as const }
  return { refusal: null, org }
}

type ChargeRow = {
  sale_id: string
  kind: 'package' | 'plan'
  quantity: number
  remaining: number
  unscheduled: number
  valid_until: string | null
  period_end: string | null
  sold_on: string
  sales_owner_user_id: string | null
}

/** Agenda o atendimento com a cobrança escolhida. Com avisos no horário, devolve-os sem gravar. */
export async function createAppointment(
  renderedOrgId: string,
  _previous: AppointmentState,
  formData: FormData,
): Promise<AppointmentState> {
  const ctx = await allowed(renderedOrgId, 'agenda.create')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org } = ctx
  const client = await createAuditedServerClient()
  if (!client) return refuse('forbidden')

  const form = readAppointmentForm(formData, org.locale)
  if (!form.ok) return refuse('review', { fieldErrors: form.fieldErrors })
  const input = form.value
  let startsAt: Date
  try {
    startsAt = toUtc(input.date, input.time, org.timezone)
  } catch {
    return refuse('review', { fieldErrors: { time: 'invalidLocalTime' } })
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

  if (!input.confirmIssues) {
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
    if (issues.length > 0) return refuse(null, { issues })
  }

  let salesOwner = input.salesOwnerId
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
    salesOwner = sale.sales_owner_user_id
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
      charge_kind: input.chargeKind,
      price_cents: input.priceCents,
      sale_id: input.saleId,
      sales_owner_user_id: salesOwner,
      notes: input.notes,
    },
  })
  if (error) {
    // Pedido já gravado que quem cria não consegue ler de volta.
    if (error.code === '23505' && error.message.includes('appointments_client_request_unique')) {
      return SAVED
    }
    return refuse(dbKey(error, org.id))
  }

  revalidatePath('/agenda')
  revalidatePath('/pacientes')
  revalidatePath('/financeiro/lancamentos')
  return SAVED
}

export type ChargeChoice = ChargeOption & {
  /** A venda tem responsável (quem recebe a comissão de venda). */
  hasOwner: boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** As vendas do paciente que podem cobrir o atendimento do serviço no dia. Só lê. */
export async function getChargeOptions(
  renderedOrgId: string,
  input: { patientId: string; serviceId: string; date: string },
): Promise<{ ok: boolean; error: string | null; options: ChargeChoice[] }> {
  const none = (error: string) => ({ ok: false, error, options: [] })
  const ctx = await allowed(renderedOrgId, 'agenda.create')
  if (ctx.refusal !== null) return none(ctx.refusal)
  if (!UUID.test(input?.patientId) || !UUID.test(input?.serviceId) || !isCivilDay(input?.date)) {
    return none('invalidValue')
  }
  const client = await createSupabaseServerClient()
  if (!client) return none('forbidden')
  const { data, error } = await client.rpc('charge_options', {
    p_org: ctx.org.id,
    p_patient_id: input.patientId,
    p_service_id: input.serviceId,
    p_day: input.date,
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
  const ctx = await allowed(renderedOrgId, 'agenda.view')
  if (ctx.refusal !== null) return none(ctx.refusal)
  const duration = input?.durationMin
  if (!Number.isInteger(duration) || duration < DURATION_MIN || duration > DURATION_MAX) {
    return none('invalidValue')
  }
  let starts: Date
  try {
    starts = toUtc(String(input.date), String(input.time), ctx.org.timezone)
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
