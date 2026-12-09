// O que public.home_overview devolve e as contas que a tela faz com isso. Módulo puro: serve à
// página, aos componentes e aos testes. O banco já aplicou permissão e alcance.
import { missingProfileFields, emptyClinicProfile, type ClinicProfile } from '@/lib/clinic/profile'
import type { CountryCode } from '@/lib/country'
import type { SetupFacts } from './setup'

export type HomeScope = 'mine' | 'team'

export type HomeCounts = { done: number; scheduled: number; no_show: number; cancelled: number }

export type HomeItem = {
  id: string
  starts_at: string
  ends_at: string
  status: 'scheduled' | 'done' | 'no_show' | 'cancelled'
  charge_kind: 'single' | 'courtesy' | 'package' | 'plan' | 'pending'
  patient: string | null
  patient_short: string | null
  service: string
  professional_id: string
  /** Só no alcance de equipe. */
  professional: string | null
}

export type HomeNext = {
  starts_at: string
  ends_at: string
  patient: string | null
  patient_short: string | null
  service: string
}

export type HomeMoney = { count: number; total_cents: number; href: string }
export type HomePendingItem = { count: number; href: string }

export type HomePending = {
  overdue?: HomeMoney
  due_today?: HomeMoney
  unrecorded?: HomePendingItem
  unpriced?: HomePendingItem
}

export type HomeBirthday = {
  id: string
  name: string
  day: number
  phone_e164: string | null
}

export type HomeFinancePeriod = {
  in_cents: number
  out_cents: number
  to_receive_cents: number
  to_pay_cents: number
  result_cents: number
}

export type HomeFinance = { today: HomeFinancePeriod; month: HomeFinancePeriod }

export type HomeProfileFacts = Pick<
  ClinicProfile,
  | 'legal_name'
  | 'tax_id'
  | 'email'
  | 'phone_e164'
  | 'postal_code'
  | 'city'
  | 'street'
  | 'street_number'
>

export type HomeSetup = {
  profile: HomeProfileFacts | null
  import_done: boolean
  has_patient: boolean
  has_appointment: boolean
  has_active_service: boolean
  hours_confirmed: boolean
  has_active_room: boolean
  active_links: number
  has_sale: boolean
  has_manual_entry: boolean
  hidden: boolean
}

export type HomeOverview = {
  today?: { counts: HomeCounts; items: HomeItem[] }
  next?: HomeNext | null
  pending?: HomePending
  birthdays?: HomeBirthday[]
  finance?: HomeFinance
  setup?: HomeSetup
}

/** Total de pendências: receitas vencidas e de hoje, sem registro e cobrança a definir. */
export function pendingTotal(pending: HomePending | undefined): number {
  if (!pending) return 0
  return (
    (pending.overdue?.count ?? 0) +
    (pending.due_today?.count ?? 0) +
    (pending.unrecorded?.count ?? 0) +
    (pending.unpriced?.count ?? 0)
  )
}

/** Quantas receitas vencidas (o "N atrasada" do cartão de Pendências). */
export const pendingOverdue = (pending: HomePending | undefined): number =>
  pending?.overdue?.count ?? 0

/** Minutos até o instante (nunca negativo). */
export function minutesUntil(at: string, now: Date | string): number {
  const nowMs = typeof now === 'string' ? Date.parse(now) : now.getTime()
  return Math.max(0, Math.round((Date.parse(at) - nowMs) / 60_000))
}

/**
 * Os fatos que o guia precisa, a partir do bloco setup do banco e do perfil que a tela já usa
 * para "Faltam N dados" (missingProfileFields).
 */
export function toSetupFacts(setup: HomeSetup, orgId: string, country: CountryCode): SetupFacts {
  const profile: ClinicProfile = { ...emptyClinicProfile(orgId), ...(setup.profile ?? {}) }
  return {
    profileComplete: missingProfileFields(profile, country).length === 0,
    importDone: setup.import_done,
    hasPatient: setup.has_patient,
    hasAppointment: setup.has_appointment,
    hasActiveService: setup.has_active_service,
    hoursConfirmed: setup.hours_confirmed,
    hasActiveRoom: setup.has_active_room,
    activeLinks: setup.active_links,
    hasSale: setup.has_sale,
    hasManualEntry: setup.has_manual_entry,
  }
}
