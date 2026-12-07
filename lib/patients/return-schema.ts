// Formulários da tela "Precisam de retorno" (tarefa 1.13): o que vem da tela, validado. Módulo
// puro. As mensagens de erro são CHAVES de messages/*.json › patients.return.errors.*.
import { z } from 'zod'

export const RETURN_CHANNELS = ['whatsapp', 'phone', 'email', 'other'] as const
export type ReturnChannel = (typeof RETURN_CHANNELS)[number]

/** O mesmo limite da coluna patient_contact_logs.outcome. */
export const RETURN_OUTCOME_MAX = 200

export type ReturnState = {
  ok: boolean
  error: string | null
  /** Campo da tela -> chave do erro. */
  fieldErrors: Record<string, string>
}

export const INITIAL_RETURN_STATE: ReturnState = { ok: false, error: null, fieldErrors: {} }

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)

const contactSchema = z.object({
  patient_id: uuid,
  channel: z.enum(RETURN_CHANNELS),
  outcome: z.string().max(RETURN_OUTCOME_MAX),
})

const nextSchema = z.object({
  patient_id: uuid,
  // Vazio limpa; a data em si (formato e passado) é conferida no servidor, com o hoje da clínica.
  day: z.string().max(10),
})

const FIELD_KEYS: Record<string, [field: string, key: string]> = {
  patient_id: ['patient', 'patientNotFound'],
  channel: ['channel', 'invalidChannel'],
  outcome: ['outcome', 'outcomeTooLong'],
  day: ['day', 'invalidDay'],
}

const text = (data: FormData, name: string) => String(data.get(name) ?? '').trim()

function fieldErrorsOf(error: z.ZodError): ReturnState['fieldErrors'] {
  const errors: ReturnState['fieldErrors'] = {}
  for (const issue of error.issues) {
    const [field, key] = FIELD_KEYS[String(issue.path[0])] ?? ['form', 'review']
    errors[field] ??= key
  }
  return errors
}

export type ContactForm =
  | { ok: true; patientId: string; channel: ReturnChannel; outcome: string | null }
  | { ok: false; fieldErrors: ReturnState['fieldErrors'] }

export function readContactForm(data: FormData): ContactForm {
  const parsed = contactSchema.safeParse({
    patient_id: text(data, 'patient_id'),
    channel: text(data, 'channel'),
    outcome: text(data, 'outcome'),
  })
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsOf(parsed.error) }
  return {
    ok: true,
    patientId: parsed.data.patient_id,
    channel: parsed.data.channel,
    outcome: parsed.data.outcome === '' ? null : parsed.data.outcome,
  }
}

export type NextContactForm =
  | { ok: true; patientId: string; day: string | null }
  | { ok: false; fieldErrors: ReturnState['fieldErrors'] }

export function readNextContactForm(data: FormData): NextContactForm {
  const parsed = nextSchema.safeParse({
    patient_id: text(data, 'patient_id'),
    day: text(data, 'day'),
  })
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsOf(parsed.error) }
  return {
    ok: true,
    patientId: parsed.data.patient_id,
    day: parsed.data.day === '' ? null : parsed.data.day,
  }
}
