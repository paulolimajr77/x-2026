// Formulário "Agendar atendimento" (doc 12 §15b): o que vem da tela, validado. Módulo puro: serve
// à Server Action, à tela e aos testes. As mensagens de erro são CHAVES de
// messages/*.json › agenda.schedule.errors.*.
import { z } from 'zod'
import { isCivilDay } from '@/lib/finance/schema'
import { parseMoneyInput, type MoneyLocale } from '@/lib/money'
import type { SlotIssue } from './slots'

/** 'pending' = "Cobrança a definir" (1.10c): sem preço nem venda; resolve-se no painel. */
export const CHARGE_KINDS = ['single', 'courtesy', 'package', 'plan', 'pending'] as const
export const APPOINTMENT_STATUSES = ['scheduled', 'done', 'cancelled', 'no_show'] as const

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
    /** Centavos, só no avulso. */
    priceCents: z.number().int().positive().max(100_000_000_000).nullable(),
    professionalId: uuid,
    date: z.string().refine(isCivilDay),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    durationMin: z.number().int().min(DURATION_MIN).max(DURATION_MAX),
    roomId: uuid.nullable(),
    initialStatus: z.enum(APPOINTMENT_STATUSES),
    notes: z.string().max(NOTES_MAX).nullable(),
    salesOwnerId: uuid.nullable(),
    /** "Agendar mesmo assim": os avisos do horário já foram vistos. */
    confirmIssues: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (isSale(value.chargeKind) && !value.saleId) {
      ctx.addIssue({ code: 'custom', path: ['saleId'], message: 'pickCharge' })
    }
    if (value.chargeKind === 'single' && value.priceCents === null) {
      ctx.addIssue({ code: 'custom', path: ['priceCents'], message: 'invalidPrice' })
    }
  })

export type AppointmentInput = z.infer<typeof appointmentSchema>

/** Campo do esquema -> [campo da tela, chave do erro]. */
const FIELD_ERRORS: Record<string, [string, string]> = {
  patientId: ['patient', 'pickPatient'],
  serviceId: ['service', 'pickService'],
  chargeKind: ['charge', 'pickCharge'],
  charge: ['charge', 'pickCharge'],
  saleId: ['charge', 'pickCharge'],
  priceCents: ['price', 'invalidPrice'],
  professionalId: ['professional', 'pickProfessional'],
  date: ['date', 'invalidDate'],
  time: ['time', 'invalidTime'],
  durationMin: ['duration', 'invalidDuration'],
  notes: ['notes', 'notesTooLong'],
}

export function readAppointmentForm(
  data: FormData,
  locale: MoneyLocale,
): { ok: true; value: AppointmentInput } | { ok: false; fieldErrors: Record<string, string> } {
  const text = (name: string) => String(data.get(name) ?? '').trim()
  const chargeKind = text('charge_kind')
  const duration = text('duration_min')
  const parsed = appointmentSchema.safeParse({
    clientRequestId: text('client_request_id'),
    patientId: text('patient_id'),
    serviceId: text('service_id'),
    chargeKind,
    saleId: isSale(chargeKind) ? text('sale_id') || null : null,
    priceCents: chargeKind === 'single' ? parseMoneyInput(text('price'), locale) || null : null,
    professionalId: text('professional_id'),
    date: text('date'),
    time: text('time'),
    durationMin: duration === '' ? Number.NaN : Number(duration),
    roomId: text('room_id') || null,
    initialStatus: text('status') || 'scheduled',
    notes: text('notes') || null,
    salesOwnerId: text('sales_owner_id') || null,
    confirmIssues: text('confirm_issues') === '1',
  })
  if (parsed.success) return { ok: true, value: parsed.data }
  return { ok: false, fieldErrors: fieldErrorsOf(parsed.error.issues) }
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
const editSchema = z.object({
  /** O updated_at que a tela viu: se o atendimento mudou, nada é gravado. */
  seenUpdatedAt: z.string().max(40),
  serviceId: uuid,
  charge: z.enum(['keep', 'single', 'courtesy', 'pending']),
  /** Centavos digitados; nulo = campo vazio. */
  priceCents: z.number().int().positive().max(100_000_000_000).nullable(),
  professionalId: uuid,
  date: z.string().refine(isCivilDay),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  durationMin: z.number().int().min(DURATION_MIN).max(DURATION_MAX),
  roomId: uuid.nullable(),
  status: z.enum(APPOINTMENT_STATUSES),
  notes: z.string().max(NOTES_MAX).nullable(),
  salesOwnerId: uuid.nullable(),
  confirmIssues: z.boolean(),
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
    professionalId: text('professional_id'),
    date: text('date'),
    time: text('time'),
    durationMin: duration === '' ? Number.NaN : Number(duration),
    roomId: text('room_id') || null,
    status: text('status'),
    notes: text('notes') || null,
    salesOwnerId: text('sales_owner_id') || null,
    confirmIssues: text('confirm_issues') === '1',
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
