// Dados da clínica (doc 12 §34): tipo, regras de completude e validação de cada cartão.
// Módulo puro (sem servidor): serve ao servidor (ações, páginas) e aos testes.
// As mensagens de erro dos esquemas são CHAVES de messages/*.json › clinicProfile.errors.*.
import { z } from 'zod'
import { getCountryConfig, validateTaxId, type CountryCode, type TaxIdKind } from '@/lib/country'

export type AccountType = 'company' | 'individual'

export const SPECIALTIES = [
  'physiotherapy',
  'pilates_pe',
  'psychology',
  'nutrition',
  'speech_therapy',
  'occupational_therapy',
  'aesthetics',
  'medicine',
  'dentistry',
  'none',
] as const
export type Specialty = (typeof SPECIALTIES)[number]

export const TEAM_SIZES = ['solo', '2_5', '6_10', '10_plus'] as const
export type TeamSize = (typeof TEAM_SIZES)[number]

/** Linha de public.clinic_profiles. */
export type ClinicProfile = {
  organization_id: string
  account_type: AccountType
  legal_name: string | null
  trade_name: string | null
  tax_id: string | null
  email: string | null
  phone_e164: string | null
  website: string | null
  instagram: string | null
  facebook: string | null
  linkedin: string | null
  youtube: string | null
  tiktok: string | null
  postal_code: string | null
  state: string | null
  city: string | null
  district: string | null
  street: string | null
  street_number: string | null
  complement: string | null
  legal_rep_name: string | null
  legal_rep_role: string | null
  legal_rep_tax_id: string | null
  legal_rep_email: string | null
  legal_rep_phone_e164: string | null
  specialties: Specialty[]
  team_size: TeamSize | null
  updated_at: string | null
  updated_by: string | null
}

export function emptyClinicProfile(organizationId: string): ClinicProfile {
  return {
    organization_id: organizationId,
    account_type: 'company',
    legal_name: null,
    trade_name: null,
    tax_id: null,
    email: null,
    phone_e164: null,
    website: null,
    instagram: null,
    facebook: null,
    linkedin: null,
    youtube: null,
    tiktok: null,
    postal_code: null,
    state: null,
    city: null,
    district: null,
    street: null,
    street_number: null,
    complement: null,
    legal_rep_name: null,
    legal_rep_role: null,
    legal_rep_tax_id: null,
    legal_rep_email: null,
    legal_rep_phone_e164: null,
    specialties: [],
    team_size: null,
    updated_at: null,
    updated_by: null,
  }
}

// ---------------------------------------------------------------------------
// Documento fiscal
// ---------------------------------------------------------------------------

/** BR empresa: CNPJ; BR pessoa: CPF; PT: NIF. */
export function taxIdKindFor(country: CountryCode, accountType: AccountType): TaxIdKind {
  if (country === 'PT') return 'nif'
  return accountType === 'company' ? 'cnpj' : 'cpf'
}

/** Forma guardada: sem pontuação nem espaços (CNPJ alfanumérico em maiúsculas). */
export const normalizeTaxId = (value: string): string =>
  value.replace(/[\s.\-/]/g, '').toUpperCase()

/** Forma de exibição com a máscara do documento. */
export function formatTaxId(kind: TaxIdKind, value: string): string {
  const d = normalizeTaxId(value)
  if (kind === 'cpf' && d.length === 11) {
    return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`
  }
  if (kind === 'cnpj' && d.length === 14) {
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
  }
  if (kind === 'nif' && d.length === 9) return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`
  return value
}

// ---------------------------------------------------------------------------
// Telefone
// ---------------------------------------------------------------------------

const E164 = /^\+[1-9][0-9]{7,14}$/

/**
 * Número digitado -> E.164 (+351912345678), ou null se não for um telefone válido.
 * Sem prefixo, vale o do país da clínica. Para os dois países da casa confere também o
 * tamanho do número nacional (PT 9 dígitos; BR 10 ou 11).
 */
export function toE164(raw: string, country: CountryCode): string | null {
  let digits = raw.trim().replace(/[\s().-]/g, '')
  if (!/^\+?\d+$/.test(digits)) return null
  if (digits.startsWith('00')) digits = `+${digits.slice(2)}`
  let full = digits
  if (!digits.startsWith('+')) {
    const national = country === 'BR' ? digits.replace(/^0/, '') : digits
    full = `${getCountryConfig(country).phonePrefix}${national}`
  }
  if (!E164.test(full)) return null
  if (full.startsWith('+351') && full.length - 4 !== 9) return null
  if (full.startsWith('+55') && ![10, 11].includes(full.length - 3)) return null
  return full
}

// ---------------------------------------------------------------------------
// Completude ("Faltam N dados")
// ---------------------------------------------------------------------------

export type MissingField = 'legal_name' | 'tax_id' | 'email' | 'phone' | 'address'

const filled = (v: string | null | undefined): v is string =>
  typeof v === 'string' && v.trim() !== ''

/** O que ainda falta na identidade da clínica (nome, documento, e-mail, telefone, endereço). */
export function missingProfileFields(p: ClinicProfile, country: CountryCode): MissingField[] {
  const missing: MissingField[] = []
  if (!filled(p.legal_name)) missing.push('legal_name')
  if (!filled(p.tax_id)) missing.push('tax_id')
  if (!filled(p.email)) missing.push('email')
  if (!filled(p.phone_e164)) missing.push('phone')
  const pattern = getCountryConfig(country).postalCodePattern
  const addressOk =
    filled(p.postal_code) &&
    pattern.test(p.postal_code.trim()) &&
    filled(p.city) &&
    filled(p.street) &&
    filled(p.street_number)
  if (!addressOk) missing.push('address')
  return missing
}

// ---------------------------------------------------------------------------
// Esquemas por cartão (zod). Vazio vira null. Mensagem = chave de clinicProfile.errors.*
// ---------------------------------------------------------------------------

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'tooLong')
    .transform((v) => (v === '' ? null : v))

const emailText = z
  .string()
  .trim()
  .max(254, 'tooLong')
  .refine((v) => v === '' || z.email().safeParse(v).success, 'invalidEmail')
  .transform((v) => (v === '' ? null : v))

const phoneText = (country: CountryCode) =>
  z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (v === '') return null
      const e164 = toE164(v, country)
      if (!e164) {
        ctx.addIssue({ code: 'custom', message: 'invalidPhone' })
        return z.NEVER
      }
      return e164
    })

const websiteText = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (v === '') return null
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`
    try {
      const url = new URL(withScheme)
      if (!['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.')) {
        throw new Error('host')
      }
    } catch {
      ctx.addIssue({ code: 'custom', message: 'invalidWebsite' })
      return z.NEVER
    }
    if (withScheme.length > 200) {
      ctx.addIssue({ code: 'custom', message: 'tooLong' })
      return z.NEVER
    }
    return withScheme
  })

export function clinicProfileSchema(country: CountryCode) {
  const postalPattern = getCountryConfig(country).postalCodePattern

  const identification = z
    .object({
      account_type: z.enum(['company', 'individual']),
      legal_name: text(120),
      trade_name: text(120),
      tax_id: text(40).transform((v) => (v === null ? null : normalizeTaxId(v))),
    })
    .superRefine((v, ctx) => {
      const kind = taxIdKindFor(country, v.account_type)
      if (v.tax_id !== null && !validateTaxId(kind, v.tax_id)) {
        ctx.addIssue({ code: 'custom', path: ['tax_id'], message: 'invalidTaxId' })
      }
    })

  const legalRep = z
    .object({
      legal_rep_name: text(120),
      legal_rep_role: text(120),
      legal_rep_tax_id: text(40).transform((v) => (v === null ? null : normalizeTaxId(v))),
      legal_rep_email: emailText,
      legal_rep_phone: phoneText(country),
    })
    .superRefine((v, ctx) => {
      const kind: TaxIdKind = country === 'PT' ? 'nif' : 'cpf'
      if (v.legal_rep_tax_id !== null && !validateTaxId(kind, v.legal_rep_tax_id)) {
        ctx.addIssue({ code: 'custom', path: ['legal_rep_tax_id'], message: 'invalidTaxId' })
      }
    })
    .transform(({ legal_rep_phone, ...rest }) => ({
      ...rest,
      legal_rep_phone_e164: legal_rep_phone,
    }))

  const contact = z
    .object({ email: emailText, phone: phoneText(country) })
    .transform(({ email, phone }) => ({ email, phone_e164: phone }))

  const social = z.object({
    website: websiteText,
    instagram: text(200),
    facebook: text(200),
    linkedin: text(200),
    youtube: text(200),
    tiktok: text(200),
  })

  const address = z.object({
    postal_code: text(12).refine((v) => v === null || postalPattern.test(v), 'invalidPostalCode'),
    state: text(60),
    city: text(80),
    district: text(80),
    street: text(120),
    street_number: text(20),
    complement: text(80),
  })

  const segments = z.object({
    specialties: z
      .array(z.enum(SPECIALTIES))
      .refine((list) => !list.includes('none') || list.length === 1, 'noneIsExclusive')
      .transform((list) => [...new Set(list)]),
    team_size: z
      .string()
      .trim()
      .transform((v) => (v === '' ? null : v))
      .pipe(z.enum(TEAM_SIZES).nullable()),
  })

  return { identification, legalRep, contact, social, address, segments }
}

export type ClinicProfileCard = keyof ReturnType<typeof clinicProfileSchema>

// ---------------------------------------------------------------------------
// Formulário -> esquema
// ---------------------------------------------------------------------------

/** Estado devolvido pelas ações de cada cartão (useActionState). */
export type ClinicFormState = {
  ok: boolean
  /** Chave de clinicProfile.errors.* (erro geral do formulário). */
  error: string | null
  /** Nome do campo -> chave de clinicProfile.errors.*. */
  fieldErrors: Record<string, string>
}

export const INITIAL_FORM_STATE: ClinicFormState = { ok: false, error: null, fieldErrors: {} }

/** Campos de texto de cada cartão, como vêm no formulário. */
export const CARD_FIELDS: Record<Exclude<ClinicProfileCard, 'segments'>, readonly string[]> = {
  identification: ['account_type', 'legal_name', 'trade_name', 'tax_id'],
  legalRep: [
    'legal_rep_name',
    'legal_rep_role',
    'legal_rep_tax_id',
    'legal_rep_email',
    'legal_rep_phone',
  ],
  contact: ['email', 'phone'],
  social: ['website', 'instagram', 'facebook', 'linkedin', 'youtube', 'tiktok'],
  address: ['postal_code', 'state', 'city', 'district', 'street', 'street_number', 'complement'],
}

/** Valores crus do formulário (campo ausente = texto vazio). */
export function rawCardValues(
  card: ClinicProfileCard,
  form: { get(name: string): unknown; getAll(name: string): unknown[] },
): Record<string, unknown> {
  const str = (name: string) => {
    const v = form.get(name)
    return typeof v === 'string' ? v : ''
  }
  if (card === 'segments') {
    return {
      specialties: form.getAll('specialties').filter((v): v is string => typeof v === 'string'),
      team_size: str('team_size'),
    }
  }
  return Object.fromEntries(CARD_FIELDS[card].map((name) => [name, str(name)]))
}

/** E.164 -> como se digita no país da clínica (PT 912 345 678; BR (11) 91234-5678). */
export function phoneForInput(e164: string | null, country: CountryCode): string {
  if (!e164) return ''
  const prefix = getCountryConfig(country).phonePrefix
  if (!e164.startsWith(prefix)) return e164
  const n = e164.slice(prefix.length)
  if (country === 'PT' && n.length === 9) return `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`
  if (country === 'BR' && (n.length === 10 || n.length === 11)) {
    const split = n.length - 4
    return `(${n.slice(0, 2)}) ${n.slice(2, split)}-${n.slice(split)}`
  }
  return e164
}
