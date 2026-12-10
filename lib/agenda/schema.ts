// Formulário "Agendar atendimento" (doc 12 §15b): o que vem da tela, validado. Módulo puro: serve
// à Server Action, à tela e aos testes. As mensagens de erro são CHAVES de
// messages/*.json › agenda.schedule.errors.*.
import { z } from 'zod'
import { isCivilDay } from '@/lib/finance/schema'
import { parseMoneyInput, type MoneyLocale } from '@/lib/money'
import type { SlotIssue } from './slots'
import { cleanNote, needsReason } from './status-reason'

/** 'pending' = "Cobrança a definir" (1.10c): sem preço nem venda; resolve-se no painel. */
export const CHARGE_KINDS = ['single', 'courtesy', 'package', 'plan', 'pending'] as const
/** Todas as situações do banco. 'pending_payment' = Aguardando pagamento (1.35): nasce e sai só pelo banco. */
export const APPOINTMENT_STATUSES = [
  'scheduled',
  'pending_payment',
  'done',
  'cancelled',
  'no_show',
] as const
/** As que uma tela pode pedir: quem decide Agendado ou Aguardando pagamento é o banco (1.35). */
export const PICKABLE_STATUSES = ['scheduled', 'done', 'cancelled', 'no_show'] as const

export const NOTES_MAX = 1000
export const DURATION_MIN = 5
export const DURATION_MAX = 720

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const isSale = (kind: string) => kind === 'package' || kind === 'plan'

export const appointmentSchema = z
  .object({
    /** Um por painel aberto: o mesmo pedido não cria dois atendimentos. */
    clientRequestId: uuid,
    patientId: uuid,
    serviceId: uuid,
    chargeKind: z.enum(CHARGE_KINDS),
    saleId: uuid.nullable(),
    /** Centavos, só no avulso. Nulo = o de tabela (1.32-I: o servidor decide). */
    priceCents: z.number().int().positive().max(100_000_000_000).nullable(),
    /** Justificativa do preço fora da tabela (1.32-I). */
    priceNote: z.string().max(200).nullable(),
    professionalId: uuid,
    date: z.string().refine(isCivilDay),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    durationMin: z.number().int().min(DURATION_MIN).max(DURATION_MAX),
    roomId: uuid.nullable(),
    initialStatus: z.enum(PICKABLE_STATUSES),
    /** Motivo e observação: só em Falta e Desmarcado (1.27). */
    statusReasonId: uuid.nullable(),
    statusNote: z.string().nullable(),
    notes: z.string().max(NOTES_MAX).nullable(),
    salesOwnerId: uuid.nullable(),
    /** "Receber agora" (1.35): a forma de pagamento do sinal (ou do valor cheio) recebido ao marcar. */
    paidNowMethod: z.string().max(40).optional(),
    /** "Marcar sem pagamento" (1.35): a justificativa; o banco exige a permissão e grava quem. */
    withoutPaymentNote: z.string().min(5).max(200).optional(),
    /** "Agendar mesmo assim": os avisos do horário já foram vistos. */
    confirmIssues: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (isSale(value.chargeKind) && !value.saleId) {
      ctx.addIssue({ code: 'custom', path: ['saleId'], message: 'pickCharge' })
    }
    if (needsReason(value.initialStatus) && !value.statusReasonId) {
      ctx.addIssue({ code: 'custom', path: ['statusReasonId'], message: 'pickReason' })
    }
    if (value.paidNowMethod && value.withoutPaymentNote) {
      ctx.addIssue({ code: 'custom', path: ['paymentChoice'], message: 'paymentChoice' })
    }
  })

export type AppointmentInput = z.infer<typeof appointmentSchema>

/** Desmarcar (1.34): quem pediu e, para perdoar a perda, a justificativa. O banco exige e confere. */
export const cancelChoiceSchema = z.object({
  requestedBy: z.enum(['patient', 'clinic']).optional(),
  waiverNote: z.string().trim().min(5).max(200).nullish(),
})

/** Remarcar dentro do prazo (1.34). O motivo só vale quando a original vira desmarcada. */
export const rescheduleSchema = cancelChoiceSchema.required({ requestedBy: true }).extend({
  reasonId: uuid.nullish(),
})

export type RescheduleChoice = z.input<typeof rescheduleSchema>

/** Campo do esquema -> [campo da tela, chave do erro]. */
const FIELD_ERRORS: Record<string, [string, string]> = {
  patientId: ['patient', 'pickPatient'],
  serviceId: ['service', 'pickService'],
  chargeKind: ['charge', 'pickCharge'],
  charge: ['charge', 'pickCharge'],
  saleId: ['charge', 'pickCharge'],
  priceCents: ['price', 'invalidPrice'],
  priceNote: ['price_note', 'priceNoteRequired'],
  professionalId: ['professional', 'pickProfessional'],
  date: ['date', 'invalidDate'],
  time: ['time', 'invalidTime'],
  durationMin: ['duration', 'invalidDuration'],
  notes: ['notes', 'notesTooLong'],
  statusReasonId: ['reason', 'pickReason'],
  statusNote: ['reason', 'noteTooLong'],
  requestedBy: ['requested_by', 'cancelRequesterRequired'],
  waiverNote: ['waiver_note', 'invalidWaiverNote'],
  rescheduleReasonId: ['reschedule_reason', 'pickReason'],
  paidNowMethod: ['paid_now', 'invalidPaymentMethod'],
  withoutPaymentNote: ['without_payment_note', 'invalidPaymentNote'],
  paymentChoice: ['without_payment_note', 'paymentChoiceConflict'],
}

export function readAppointmentForm(
  data: FormData,
  locale: MoneyLocale,
): { ok: true; value: AppointmentInput } | { ok: false; fieldErrors: Record<string, string> } {
  const text = (name: string) => String(data.get(name) ?? '').trim()
  const chargeKind = text('charge_kind')
  const duration = text('duration_min')
  const status = text('status') || 'scheduled'
  const reason = readReason(status, text)
  const parsed = appointmentSchema.safeParse({
    clientRequestId: text('client_request_id'),
    patientId: text('patient_id'),
    serviceId: text('service_id'),
    chargeKind,
    saleId: isSale(chargeKind) ? text('sale_id') || null : null,
    // Digitado e que não é um valor maior que zero vira -1: recusado, não ignorado.
    priceCents:
      chargeKind === 'single' && text('price') !== ''
        ? parseMoneyInput(text('price'), locale) || -1
        : null,
    priceNote: chargeKind === 'single' ? text('price_note') || null : null,
    professionalId: text('professional_id'),
    date: text('date'),
    time: text('time'),
    durationMin: duration === '' ? Number.NaN : Number(duration),
    roomId: text('room_id') || null,
    initialStatus: status,
    ...reason,
    notes: text('notes') || null,
    salesOwnerId: text('sales_owner_id') || null,
    paidNowMethod: text('paid_now_method') || undefined,
    // Preenchido mas fora de 5 a 200 caracteres: o esquema recusa (não vira "sem justificativa").
    withoutPaymentNote: text('without_payment_note') || undefined,
    confirmIssues: text('confirm_issues') === '1',
  })
  if (parsed.success) return { ok: true, value: parsed.data }
  return { ok: false, fieldErrors: fieldErrorsOf(parsed.error.issues) }
}

/** Fora de Falta e Desmarcado, o motivo que a tela mandar é ignorado. */
function readReason(status: string, text: (name: string) => string) {
  if (!needsReason(status)) return { statusReasonId: null, statusNote: null }
  const note = cleanNote(text('status_note'))
  // Grande demais: segue um valor que o esquema recusa (número no lugar de texto).
  return {
    statusReasonId: text('status_reason_id') || null,
    statusNote: note === undefined ? 0 : note,
  }
}

function fieldErrorsOf(issues: { path: PropertyKey[] }[]): Record<string, string> {
  const fieldErrors: Record<string, string> = {}
  for (const issue of issues) {
    const [field, key] = FIELD_ERRORS[String(issue.path[0])] ?? ['form', 'invalidValue']
    fieldErrors[field] = key
  }
  return fieldErrors
}

/**
 * "Editar atendimento" (doc 12 §29b). O paciente não entra: está travado. "keep" = continua no
 * pacote ou plano em que está. Preço vazio = o servidor decide (mantém, quando pode).
 */
// Mesmas regras de campo do agendamento: uma regra só para criar e editar.
const {
  priceCents,
  priceNote,
  professionalId,
  date,
  time,
  durationMin,
  roomId,
  statusReasonId,
  statusNote,
  notes,
  salesOwnerId,
  confirmIssues,
} = appointmentSchema.shape

const editSchema = z.object({
  /** O updated_at que a tela viu: se o atendimento mudou, nada é gravado. */
  seenUpdatedAt: z.string().max(40),
  serviceId: uuid,
  charge: z.enum(['keep', 'single', 'courtesy', 'pending']),
  /** Centavos digitados; nulo = campo vazio. */
  priceCents,
  priceNote,
  professionalId,
  date,
  time,
  durationMin,
  roomId,
  status: z.enum(APPOINTMENT_STATUSES),
  statusReasonId,
  statusNote,
  notes,
  salesOwnerId,
  confirmIssues,
  /** Desmarcar, ou mudar a hora dentro do prazo (1.34). */
  ...cancelChoiceSchema.shape,
  rescheduleReasonId: uuid.optional(),
})

export type AppointmentEditInput = z.infer<typeof editSchema>

export function readAppointmentEditForm(
  data: FormData,
  locale: MoneyLocale,
): { ok: true; value: AppointmentEditInput } | { ok: false; fieldErrors: Record<string, string> } {
  const text = (name: string) => String(data.get(name) ?? '').trim()
  const duration = text('duration_min')
  const price = text('price')
  const charge = text('charge')
  const parsed = editSchema.safeParse({
    seenUpdatedAt: text('updated_at'),
    serviceId: text('service_id'),
    charge,
    // Digitado e que não é um valor maior que zero vira -1: recusado, não ignorado.
    priceCents: charge === 'single' && price !== '' ? parseMoneyInput(price, locale) || -1 : null,
    priceNote: charge === 'single' ? text('price_note') || null : null,
    professionalId: text('professional_id'),
    date: text('date'),
    time: text('time'),
    durationMin: duration === '' ? Number.NaN : Number(duration),
    roomId: text('room_id') || null,
    status: text('status'),
    ...readReason(text('status'), text),
    notes: text('notes') || null,
    salesOwnerId: text('sales_owner_id') || null,
    confirmIssues: text('confirm_issues') === '1',
    requestedBy: text('requested_by') || undefined,
    waiverNote: text('waiver_note') || undefined,
    rescheduleReasonId: text('reschedule_reason_id') || undefined,
  })
  if (parsed.success) return { ok: true, value: parsed.data }
  return { ok: false, fieldErrors: fieldErrorsOf(parsed.error.issues) }
}

/** Resposta de createAppointment e de updateAppointment. */
export type AppointmentState = {
  ok: boolean
  error: string | null
  fieldErrors: Record<string, string>
  /** Avisos do horário que pedem "Agendar mesmo assim": nada foi gravado. */
  issues: SlotIssue[]
}
export const INITIAL_APPOINTMENT_STATE: AppointmentState = {
  ok: false,
  error: null,
  fieldErrors: {},
  issues: [],
}
