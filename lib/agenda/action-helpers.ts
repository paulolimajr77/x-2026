// Ajudantes das ações de servidor da agenda, usados por mais de um arquivo 'use server' (lá toda
// exportação vira ação; por isso moram aqui).
import 'server-only'
import { revalidatePath } from 'next/cache'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { OrgForWrite } from '@/lib/tenancy/write-org'
import { priceDecision } from './price'
import { readTablePrice } from './price-read'
import type { AppointmentState } from './schema'

type DbError = { message: string; code?: string }

// Mensagem do banco -> chave de agenda.schedule.errors.*
const DB_ERRORS: [needle: string, key: string][] = [
  ['room_full', 'roomFull'],
  ['group_requires_room', 'groupRequiresRoom'],
  ['sale_exhausted', 'saleExhausted'],
  ['sale_expired', 'saleExpired'],
  ['sale_out_of_period', 'saleOutOfPeriod'],
  ['sale_cancelled', 'saleCancelled'],
  ['sale_patient_mismatch', 'saleUnavailable'],
  ['sale_service_mismatch', 'saleUnavailable'],
  ['sale_charge_mismatch', 'saleUnavailable'],
  ['invalid_professional', 'invalidProfessional'],
  ['outside_professional_hours', 'outsideProfessionalHours'],
  ['slot_blocked', 'slotBlocked'],
  ['outside_clinic_hours', 'outsideClinicHours'],
  ['clinic_closed_day', 'clinicClosedDay'],
  ['professional_not_in_service', 'professionalNotInService'],
  ['price_not_allowed', 'priceNotAllowed'],
  ['price_note_required', 'priceNoteRequired'],
  ['courtesy_not_allowed', 'courtesyNotAllowed'],
  ['invalid_sales_owner', 'invalidOwner'],
  ['status_via_record', 'statusViaRecord'],
  ['status_reason_required', 'reasonRequired'],
  ['reason_required', 'reasonRequired'],
  ['invalid_reason', 'invalidReason'],
  ['status_reason_invalid', 'reasonInvalid'],
  ['charge_already_paid', 'chargeAlreadyPaid'],
  ['single_not_sold', 'singleNotSold'],
  ['appointment_changed', 'appointmentChanged'],
  ['patient_not_visible', 'patientNotVisible'],
  ['patient_archived', 'patientArchived'],
  ['appointment_not_found', 'appointmentNotFound'],
  ['bulk_not_scheduled', 'bulkNotScheduled'],
  ['too_many_items', 'tooManyItems'],
  ['service_not_allowed', 'serviceNotAllowed'],
  ['done_service_locked', 'doneServiceLocked'],
  ['sale_not_found', 'saleUnavailable'],
  ['pending_requires_package_only', 'pendingRequiresPackageOnly'],
  ['invalid_status', 'invalidStatus'],
  ['cancel_requester_required', 'cancelRequesterRequired'],
  ['waive_not_allowed', 'waiveNotAllowed'],
  ['late_reschedule_needs_choice', 'lateRescheduleNeedsChoice'],
  ['invalid_waiver_note', 'invalidWaiverNote'],
  // Marcar só com pagamento (1.35). payment_pending_locked antes de payment_pending (um contém o outro).
  ['payment_pending_locked', 'paymentPendingLocked'],
  ['payment_pending', 'paymentPending'],
  ['payment_required', 'paymentRequired'],
  ['pending_charge_needs_exception', 'pendingChargeNeedsException'],
  ['invalid_payment_method', 'invalidPaymentMethod'],
  ['invalid_payment_note', 'invalidPaymentNote'],
  ['payment_not_received', 'paymentNotReceived'],
]

export function dbKey(error: DbError, orgId: string): string {
  for (const [needle, key] of DB_ERRORS) if (error.message.includes(needle)) return key
  // "Marcar sem pagamento" sem a permissão (1.35): o banco responde exatamente not_allowed.
  if (error.code === '42501' && error.message === 'not_allowed')
    return 'bookWithoutPaymentNotAllowed'
  if (error.code === '42501') return 'forbidden'
  if (error.code === '23503') return 'invalidReference'
  logError(new Error(`agenda: ${error.code ?? ''} ${error.message}`), { route: 'agenda', orgId })
  return 'generic'
}

export const refuse = (
  error: string | null,
  extra: Partial<AppointmentState> = {},
): AppointmentState => ({
  ok: false,
  error,
  fieldErrors: {},
  issues: [],
  ...extra,
})

/** Vê valores (finance.view ou patients.finance_view): só quem vê lê o preço de tabela (1.43). */
export async function canSeeMoney(): Promise<boolean> {
  return (
    (await checkPermission('finance.view')).allowed ||
    (await checkPermission('patients.finance_view')).allowed
  )
}

/**
 * Preço do avulso (1.32-I, 1.43): o de tabela, ou outro com a permissão e a justificativa. Quem não
 * vê valores não lê a tabela: sem preço enviado o preço sai nulo e o banco põe o de tabela
 * (app.appointments_price_guard); com preço enviado o banco decide (recusa se for diferente e a
 * pessoa não tiver agenda.price_override).
 */
export async function decidePrice(
  client: AppSupabaseClient,
  orgId: string,
  input: { serviceId: string; sent: number | null; note: string | null; seeMoney: boolean },
): Promise<
  | { ok: true; value: { price_cents: number | null; price_note: string | null } }
  | { ok: false; refusal: AppointmentState }
> {
  if (!input.seeMoney) {
    return {
      ok: true,
      value: {
        price_cents: input.sent,
        price_note: input.sent === null ? null : input.note?.trim() || null,
      },
    }
  }
  const table = await readTablePrice(client, orgId, input.serviceId)
  if (!table.ok) return { ok: false, refusal: refuse(dbKey(table.error, orgId)) }
  const canOverride =
    input.sent !== null && input.sent !== table.cents
      ? (await checkPermission('agenda.price_override')).allowed
      : false
  const decided = priceDecision({
    table: table.cents,
    sent: input.sent,
    canOverride,
    note: input.note,
  })
  if (decided.ok) {
    return { ok: true, value: { price_cents: decided.priceCents, price_note: decided.note } }
  }
  const field = decided.error === 'priceNoteRequired' ? 'price_note' : 'price'
  return { ok: false, refusal: refuse('review', { fieldErrors: { [field]: decided.error } }) }
}

export const SAVED: AppointmentState = { ok: true, error: null, fieldErrors: {}, issues: [] }

export type AgendaPermission =
  'agenda.create' | 'agenda.view' | 'agenda.edit' | 'agenda.delete' | 'agenda.change_status'

/** Clínica ativa (o id da tela só é comparado) e permissão. */
export async function allowed({ org, refusal }: OrgForWrite, permission: AgendaPermission) {
  if (!org) return { refusal }
  if (!(await checkPermission(permission)).allowed) return { refusal: 'forbidden' as const }
  return { refusal: null, org }
}

export type ChargeRow = {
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

export function revalidateAppointments() {
  revalidatePath('/agenda')
  revalidatePath('/pacientes')
  revalidatePath('/vendas')
  revalidatePath('/financeiro/lancamentos')
}

export type PanelResult = { ok: boolean; error: string | null }

export const done = (): PanelResult => {
  revalidateAppointments()
  return { ok: true, error: null }
}
export const no = (error: string): PanelResult => ({ ok: false, error })

// Instante como o banco o devolve; vai de volta na consulta sem conversão (microssegundos).
export const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/

/** Clínica, permissão, atendimento e o cliente que grava (com o contexto de auditoria). */
export async function writing(write: OrgForWrite, permission: AgendaPermission, validId: boolean) {
  const ctx = await allowed(write, permission)
  if (ctx.refusal !== null) return { refusal: ctx.refusal }
  if (!validId) return { refusal: 'appointmentNotFound' as const }
  const client = await createAuditedServerClient()
  if (!client) return { refusal: 'forbidden' as const }
  return { refusal: null, org: ctx.org, client }
}
