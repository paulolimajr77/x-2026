// Solicitar dados por link (1.12): o que o paciente pode enviar e a mensagem do convite.
// Módulo puro: serve à página pública, às ações de servidor e aos testes.
import type { CountryCode } from '@/lib/country'
import { fullPatientSchema } from './schema'

/** Campos do formulário público. Nome, telefone, seguro e situação ficam de fora de propósito. */
export const INTAKE_FIELDS = [
  'preferred_name',
  'birth_date',
  'tax_id',
  'gender',
  'occupation',
  'email',
  'postal_code',
  'state',
  'city',
  'district',
  'street',
  'street_number',
  'complement',
  'emergency_name',
  'emergency_phone',
  'billing_kind',
  'billing_name',
  'billing_tax_id',
  'billing_email',
  'billing_phone',
  'billing_birth_date',
] as const
export type IntakeField = (typeof INTAKE_FIELDS)[number]

/** Campo do formulário -> coluna do banco, quando o nome muda. */
const COLUMN: Partial<Record<IntakeField, string>> = {
  emergency_phone: 'emergency_phone_e164',
  billing_phone: 'billing_phone_e164',
}

export type IntakeState = {
  ok: boolean
  error: string | null
  fieldErrors: Record<string, string>
}
export const INITIAL_INTAKE_STATE: IntakeState = { ok: false, error: null, fieldErrors: {} }

export type IntakeParse =
  | { ok: true; data: Record<string, string> }
  | { ok: false; error: 'review' | 'empty'; fieldErrors: Record<string, string> }

/** Valida com as mesmas regras do cadastro pela tela e devolve só o que foi preenchido. */
export function parseIntake(
  country: CountryCode,
  todayISO: string,
  fields: Record<string, string>,
): IntakeParse {
  const sent: Record<string, string> = {}
  for (const name of INTAKE_FIELDS) {
    const value = (fields[name] ?? '').trim()
    if (value) sent[name] = value
  }
  // "Pessoa ou empresa" sozinho não é dado de faturação.
  const billing = Object.keys(sent).some((k) => k.startsWith('billing_') && k !== 'billing_kind')
  if (!billing) delete sent.billing_kind
  if (Object.keys(sent).length === 0) return { ok: false, error: 'empty', fieldErrors: {} }

  // Nome e telefone são obrigatórios no esquema do cadastro: entram de enchimento e saem.
  const parsed = fullPatientSchema(country, todayISO).safeParse({
    ...sent,
    full_name: 'intake',
    phone: '+351910000000',
  })
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message
    return { ok: false, error: 'review', fieldErrors }
  }

  const row = parsed.data as unknown as Record<string, unknown>
  const data: Record<string, string> = {}
  for (const name of INTAKE_FIELDS) {
    if (!(name in sent)) continue
    const column = COLUMN[name] ?? name
    const value = row[column]
    if (typeof value === 'string' && value) data[column] = value
  }
  return { ok: true, data }
}

export type IntakeMessageVars = { paciente: string; clinica: string; link: string }

export const INTAKE_MESSAGE_MAX = 1000

/** Troca {paciente}, {clinica} e {link}. Sem {link} na mensagem, o link vai no fim. */
export function fillIntakeMessage(template: string, vars: IntakeMessageVars): string {
  const filled = template.replace(
    /\{(paciente|clinica|link)\}/g,
    (_, key: keyof IntakeMessageVars) => vars[key],
  )
  return template.includes('{link}') ? filled : `${filled}\n${vars.link}`
}
