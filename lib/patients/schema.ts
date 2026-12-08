// Pacientes (doc 12 §16b-d e §60): listas fixas, idade e validação do cadastro rápido e do
// completo. Módulo puro: serve à tela, à Server Action e aos testes.
// As mensagens de erro são CHAVES de messages/*.json › patients.errors.*.
import { z } from 'zod'
import { getCountryConfig, validateTaxId, type CountryCode } from '@/lib/country'
import { normalizePhone } from './phone'

/** Canais de origem padrão (public.lead_channels.default_key). O nome vem do i18n. */
export const LEAD_CHANNEL_KEYS = [
  'whatsapp',
  'referral',
  'phone',
  'facebook',
  'google',
  'instagram',
  'website',
  'automation',
] as const
export type LeadChannelKey = (typeof LEAD_CHANNEL_KEYS)[number]

export const GENDERS = ['undisclosed', 'female', 'male', 'non_binary', 'other'] as const
export const RELATIONSHIPS = ['parent', 'legal_guardian', 'spouse', 'other'] as const
export type Relationship = (typeof RELATIONSHIPS)[number]
export type BillingKind = 'person' | 'company'

export const NAME_MAX = 120
export const PREFERRED_NAME_MAX = 60
export const COMPLAINT_MAX = 500
export const LIST_NAME_MAX = 40

export type LeadChannel = {
  id: string
  default_key: LeadChannelKey | null
  name: string | null
  archived_at: string | null
}
export type Insurance = { id: string; name: string; active: boolean }

/** Ordem das listas: os padrões na ordem de LEAD_CHANNEL_KEYS, depois os da clínica como vieram. */
export function sortChannels(channels: LeadChannel[]): LeadChannel[] {
  const rank = (c: LeadChannel) =>
    c.default_key ? LEAD_CHANNEL_KEYS.indexOf(c.default_key) : LEAD_CHANNEL_KEYS.length
  return [...channels].sort((a, b) => rank(a) - rank(b))
}

/** Rótulo de paciente (public.search_patient_labels). */
export type PatientLabel = {
  id: string
  full_name: string
  preferred_name: string | null
  phone_last4: string | null
}

export type DuplicatePatient = { id: string; name: string }

/** Resposta do cadastro do responsável feito na hora (só nome e telefone). */
export type ResponsibleResult =
  | { ok: true; patient: PatientLabel }
  | { ok: false; error: string; fieldErrors: Record<string, string>; existing?: PatientLabel[] }

/** Rótulo a partir da linha gravada: últimos 4 dígitos do telefone, ou null sem telefone. */
export function toPatientLabel(row: {
  id: string
  full_name: string
  preferred_name: string | null
  phone_e164: string | null
}): PatientLabel {
  return {
    id: row.id,
    full_name: row.full_name,
    preferred_name: row.preferred_name,
    phone_last4: row.phone_e164 ? row.phone_e164.slice(-4) : null,
  }
}

/** Campos da faturação (pessoa singular/física) prontos para preencher. */
export type BillingPrefill = {
  billing_name: string
  billing_tax_id: string
  billing_birth_date: string
  billing_phone: string
  billing_email: string
}

/** Dados do responsável -> campos da faturação (pessoa singular/física). null vira ''. */
export function billingFromResponsible(row: {
  full_name: string
  tax_id: string | null
  birth_date: string | null
  phone_e164: string | null
  email: string | null
}): BillingPrefill {
  return {
    billing_name: row.full_name,
    billing_tax_id: row.tax_id ?? '',
    // O banco entrega a data civil em AAAA-MM-DD, o formato do <input type="date">.
    billing_birth_date: row.birth_date ?? '',
    billing_phone: row.phone_e164 ?? '',
    billing_email: row.email ?? '',
  }
}

export type PatientFormState = {
  ok: boolean
  error: string | null
  fieldErrors: Record<string, string>
  /** Há quem use o telefone e ainda não se decidiu: nada foi gravado. */
  duplicates?: DuplicatePatient[]
  /** Junto dos repetidos: quem pode ser o responsável (titulares; nunca um dependente). */
  responsibles?: DuplicatePatient[]
  /** Cadastro novo gravado: o id, para oferecer "Solicitar dados agora". */
  createdId?: string
}
export const INITIAL_PATIENT_STATE: PatientFormState = { ok: false, error: null, fieldErrors: {} }

/** Resposta das ações das listas (canais e convênios). */
export type ListFormState = { ok: boolean; error: string | null }
export const INITIAL_LIST_STATE: ListFormState = { ok: false, error: null }

/** Menor de 18 anos em `todayISO`. Datas civis 'AAAA-MM-DD'; sem data, não é menor. */
export function isMinor(birthISO: string, todayISO: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthISO)) return false
  const years = Number(todayISO.slice(0, 4)) - Number(birthISO.slice(0, 4))
  const beforeBirthday = todayISO.slice(5) < birthISO.slice(5)
  return years - (beforeBirthday ? 1 : 0) < 18
}

// ---------------------------------------------------------------------------
// Peças dos esquemas. Campo ausente = vazio; vazio vira null.
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const raw = () => z.string().trim().default('')
const text = (max: number) =>
  raw()
    .pipe(z.string().max(max, 'tooLong'))
    .transform((v) => v || null)

const emailText = raw()
  .refine((v) => v === '' || (v.length <= 254 && z.email().safeParse(v).success), 'invalidEmail')
  .transform((v) => v || null)

const toE164 = (country: CountryCode) => (v: string, ctx: z.RefinementCtx) => {
  if (v === '') return null
  const e164 = normalizePhone(v, country)
  if (e164) return e164
  ctx.addIssue({ code: 'custom', message: 'invalidPhone' })
  return z.NEVER
}
const phoneText = (country: CountryCode) => raw().transform(toE164(country))

/** Documento sem pontuação nem espaços (CNPJ alfanumérico em maiúsculas). */
const taxIdText = () => raw().transform((v) => v.replace(/[\s.\-/]/g, '').toUpperCase() || null)

const realDate = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const date = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === v
}
const birthDate = (todayISO: string) =>
  raw()
    .refine(
      (v) => v === '' || (realDate(v) && v >= '1900-01-01' && v <= todayISO),
      'invalidBirthDate',
    )
    .transform((v) => v || null)

const reference = () =>
  raw()
    .refine((v) => v === '' || UUID_RE.test(v), 'invalidReference')
    .transform((v) => v || null)

const checkbox = () => raw().transform((v) => v === 'on' || v === 'true')

const choice = <const T extends readonly [string, ...string[]]>(options: T, fallback: T[number]) =>
  raw()
    .transform((v) => v || fallback)
    .pipe(z.enum(options, 'invalidValue'))

// ---------------------------------------------------------------------------
// Cadastro rápido (4 campos) e completo
// ---------------------------------------------------------------------------

const quickShape = (country: CountryCode) => ({
  full_name: raw().pipe(z.string().min(2, 'nameRequired').max(NAME_MAX, 'tooLong')),
  preferred_name: text(PREFERRED_NAME_MAX),
  phone: raw().pipe(z.string().min(1, 'phoneRequired')).transform(toE164(country)),
  chief_complaint: text(COMPLAINT_MAX),
})

export function quickPatientSchema(country: CountryCode) {
  return z
    .object(quickShape(country))
    .transform(({ phone, ...rest }) => ({ ...rest, phone_e164: phone as string }))
}

export function fullPatientSchema(country: CountryCode, todayISO: string) {
  const postal = getCountryConfig(country).postalCodePattern
  const personKind = country === 'PT' ? 'nif' : 'cpf'
  const companyKind = country === 'PT' ? 'nif' : 'cnpj'

  return z
    .object({
      ...quickShape(country),
      uses_social_name: checkbox(),
      tax_id: taxIdText().refine((v) => v === null || validateTaxId(personKind, v), 'invalidTaxId'),
      birth_date: birthDate(todayISO),
      gender: choice(GENDERS, 'undisclosed'),
      occupation: text(80),
      email: emailText,
      postal_code: text(12).refine((v) => v === null || postal.test(v), 'invalidPostalCode'),
      state: text(60),
      city: text(80),
      district: text(80),
      street: text(120),
      street_number: text(20),
      complement: text(80),
      billing_kind: choice(['person', 'company'], 'person'),
      billing_name: text(120),
      billing_tax_id: taxIdText(),
      billing_email: emailText,
      billing_phone: phoneText(country),
      billing_birth_date: birthDate(todayISO),
      emergency_name: text(120),
      emergency_phone: phoneText(country),
      origin_channel_id: reference(),
      referred_by_patient_id: reference(),
      insurance_id: reference(),
      // Número do beneficiário / da carteirinha (1.10c): o mesmo formato que o banco cobra.
      insurance_number: raw()
        .transform((v) => v.trim())
        .refine((v) => v === '' || /^[A-Za-z0-9 ./-]{1,40}$/.test(v), 'insuranceNumberInvalid')
        .transform((v) => v || null),
      responsible_patient_id: reference(),
      responsible_relationship: raw()
        .refine((v) => v === '' || (RELATIONSHIPS as readonly string[]).includes(v), 'invalidValue')
        .transform((v) => (v || null) as Relationship | null),
      guardian_consent: checkbox(),
    })
    .superRefine((v, ctx) => {
      const kind = v.billing_kind === 'company' ? companyKind : personKind
      if (v.billing_tax_id !== null && !validateTaxId(kind, v.billing_tax_id)) {
        ctx.addIssue({ code: 'custom', path: ['billing_tax_id'], message: 'invalidTaxId' })
      }
      if (v.responsible_patient_id && !v.responsible_relationship) {
        ctx.addIssue({
          code: 'custom',
          path: ['responsible_relationship'],
          message: 'relationshipRequired',
        })
      }
    })
    .transform(({ phone, billing_phone, emergency_phone, ...rest }) => {
      const company = rest.billing_kind === 'company'
      return {
        ...rest,
        phone_e164: phone as string,
        // Pessoa jurídica: razão social, documento e e-mail de contato (doc 12 §60).
        billing_phone_e164: company ? null : billing_phone,
        billing_birth_date: company ? null : rest.billing_birth_date,
        emergency_phone_e164: emergency_phone,
        referred_by_patient_id: rest.origin_channel_id ? rest.referred_by_patient_id : null,
        // Sem seguro não há número (o banco também recusa).
        insurance_number: rest.insurance_id ? rest.insurance_number : null,
        responsible_relationship: rest.responsible_patient_id
          ? rest.responsible_relationship
          : null,
      }
    })
}
