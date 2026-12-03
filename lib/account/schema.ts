// Meu perfil: validação e tradução de erro do banco. Módulo puro (serve ao servidor, à tela e
// aos testes). As mensagens de erro são CHAVES de messages/*.json › myProfile.errors.*.
import { z } from 'zod'
import { AGENDA_COLOR_KEYS } from '@/lib/agenda/colors'
import { toE164 } from '@/lib/clinic/profile'
import type { CountryCode } from '@/lib/country'

export const AGENDA_VIEWS = ['auto', 'day', 'three_days', 'week', 'month', 'rooms'] as const
export type AgendaView = (typeof AGENDA_VIEWS)[number]

/** Painel de profissionais da agenda: preferência deste aparelho (localStorage). */
export const PANEL_STORAGE_KEY = 'clinic-ai:agenda-professionals-panel'
export const PANEL_MODES = ['auto', 'open', 'collapsed'] as const
export type PanelMode = (typeof PANEL_MODES)[number]

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'tooLong')
    .transform((v) => (v === '' ? null : v))

const phone = (country: CountryCode) =>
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

/** Dia civil AAAA-MM-DD que existe, de 1900 até hoje. */
const birthDate = z
  .string()
  .trim()
  .refine((v) => {
    if (v === '') return true
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
    const date = new Date(`${v}T00:00:00Z`)
    return (
      !Number.isNaN(date.getTime()) &&
      date.toISOString().startsWith(v) &&
      v >= '1900-01-01' &&
      date.getTime() <= Date.now()
    )
  }, 'invalidDate')
  .transform((v) => (v === '' ? null : v))

/** `country` só define o prefixo de um telefone digitado sem ele. */
export function myDataSchema(country: CountryCode) {
  return z
    .object({
      fullName: z.string().trim().min(1, 'required').max(120, 'tooLong'),
      preferredName: text(60),
      phone: phone(country),
      birthDate,
      taxId: text(20),
      emergencyName: text(120),
      emergencyPhone: phone(country),
      postalCode: text(12),
      state: text(60),
      city: text(80),
      district: text(80),
      street: text(120),
      streetNumber: text(20),
      complement: text(80),
    })
    .transform((v) => ({
      full_name: v.fullName,
      preferred_name: v.preferredName,
      phone_e164: v.phone,
      birth_date: v.birthDate,
      tax_id: v.taxId,
      emergency_name: v.emergencyName,
      emergency_phone_e164: v.emergencyPhone,
      postal_code: v.postalCode,
      state: v.state,
      city: v.city,
      district: v.district,
      street: v.street,
      street_number: v.streetNumber,
      complement: v.complement,
    }))
}

export const MY_DATA_FIELDS = [
  'fullName',
  'preferredName',
  'phone',
  'birthDate',
  'taxId',
  'emergencyName',
  'emergencyPhone',
  'postalCode',
  'state',
  'city',
  'district',
  'street',
  'streetNumber',
  'complement',
] as const

/** Preferências do próprio vínculo. Campo ausente = não mexe; ao menos um. */
export const prefsSchema = z
  .object({
    agendaColor: z.enum(AGENDA_COLOR_KEYS, 'invalidValue').optional(),
    agendaDefaultView: z.enum(AGENDA_VIEWS, 'invalidValue').optional(),
  })
  .refine((v) => v.agendaColor !== undefined || v.agendaDefaultView !== undefined, 'invalidValue')

export type AccountFormState = {
  status: 'idle' | 'saved' | 'error'
  /** Chave de myProfile.errors.* (erro geral). */
  error: string | null
  /** Nome do campo -> chave de myProfile.errors.*. */
  fieldErrors: Record<string, string>
}
export const INITIAL_ACCOUNT_STATE: AccountFormState = {
  status: 'idle',
  error: null,
  fieldErrors: {},
}

/** Linha de public.user_profiles (a própria). */
export type UserProfile = {
  full_name: string
  preferred_name: string | null
  phone_e164: string | null
  birth_date: string | null
  tax_id: string | null
  emergency_name: string | null
  emergency_phone_e164: string | null
  postal_code: string | null
  state: string | null
  city: string | null
  district: string | null
  street: string | null
  street_number: string | null
  complement: string | null
}

export const PASSWORD_MIN = 10

/** Troca de senha. A regra é a do Auth: 10 caracteres ou mais, com letras e números. */
export const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'required').max(1024, 'tooLong'),
    newPassword: z
      .string()
      .max(72, 'tooLong')
      .refine((v) => v.length >= PASSWORD_MIN && /[a-z]/i.test(v) && /\d/.test(v), 'weakPassword'),
    confirmPassword: z.string(),
    /** Código do autenticador (só quem tem segundo fator). */
    code: z
      .string()
      .trim()
      .regex(/^(\d{6})?$/, 'invalidCode'),
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    message: 'samePassword',
    path: ['newPassword'],
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    message: 'mismatch',
    path: ['confirmPassword'],
  })

/** Erro do Supabase Auth na troca de senha -> chave de myProfile.errors.*. */
export function mapPasswordError(
  step: 'signIn' | 'mfa' | 'update',
  error: { code?: string; status?: number },
): string {
  if (error.status === 429) return 'rateLimited'
  if (step === 'signIn') return error.code === 'invalid_credentials' ? 'wrongPassword' : 'generic'
  if (step === 'mfa') return error.code?.startsWith('mfa_') ? 'invalidCode' : 'generic'
  if (error.code === 'same_password') return 'samePassword'
  return error.code === 'weak_password' ? 'weakPassword' : 'generic'
}

const DB_ERRORS: Record<string, string> = {
  session_not_active: 'sessionNotActive',
  mfa_required: 'mfaRequired',
  cannot_end_current: 'cannotEndCurrent',
  not_member: 'forbidden',
  not_authenticated: 'forbidden',
  invalid_value: 'invalidValue',
}

export function mapAccountDbError(error: { message?: string | null }): string {
  return DB_ERRORS[error.message ?? ''] ?? 'generic'
}
