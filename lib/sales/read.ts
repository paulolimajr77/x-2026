// SÓ SERVIDOR. O que o painel "Nova venda" precisa para desenhar e conferir a venda, lido com o
// cliente da sessão e SEMPRE filtrado pela clínica ativa conferida no servidor (a RLS confere de
// novo). O preço que a tela mostra é só prévia: o servidor refaz a conta ao registrar.
import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { getTranslations } from 'next-intl/server'
import type { MethodOption, Money } from '@/components/finance/shared'
import { getMyPermissions } from '@/lib/auth/guards'
import type { BusinessHours, ClinicHolidayRow } from '@/lib/clinic/holidays'
import { addDaysTo } from '@/lib/finance/recurrence'
import { todayIn } from '@/lib/dates'
import { closedDaysBetween } from './closed-days'
import { clinicPaymentMethods } from '@/lib/payment-methods'
import type { CountryCode } from '@/lib/country'
import type { Insurance, LeadChannel } from '@/lib/patients/schema'
import { sortChannels } from '@/lib/patients/schema'
import { getSessionUser } from '@/lib/supabase/server'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import type { ServicePack } from '@/lib/services/packs'
import { withMemberNames } from '@/lib/team/member-name'
import type { SaleServiceOption } from './draft'

export type SalePerson = { id: string; name: string }

/** O que o "Novo paciente" (dentro do painel) precisa. Nulo = quem vende não cadastra paciente. */
export type SalePatientForm = {
  country: CountryCode
  today: string
  channels: LeadChannel[]
  insurances: Insurance[]
  canManageLists: boolean
}

export type SaleOptions = {
  services: SaleServiceOption[]
  methods: MethodOption[]
  /** Profissionais de saúde ativos. */
  professionals: SalePerson[]
  rooms: SalePerson[]
  /** A equipe ativa (para "responsável pela venda"). */
  members: SalePerson[]
  /** Quem está logado: o "responsável pela venda" abre com ele (1.46). */
  currentUserId: string | null
  today: string
  tz: string
  /**
   * Feriados e dias sem expediente da clínica, de um mês antes de hoje a ~3 anos à frente (1.42):
   * "Agendar agora" não marca sessão nesses dias. Fora da janela, nada é pulado.
   */
  closedDays: string[]
  money: Money
  /** Quem não pode agendar não vê "Agendar agora" (o banco recusaria). */
  canSchedule: boolean
  /** "1ª parcela já paga" só com sales.first_paid (1.32-J1; o banco recusaria). */
  canFirstPaid: boolean
  /** "Registar pack" leva ao editor do serviço: só com clinic_settings.services_edit (1.33). */
  canEditServices: boolean
  patientForm: SalePatientForm | null
}

type ServiceRow = {
  id: string
  name: string
  duration_min: number
  is_group_class: boolean
  sells_package: boolean
  sells_plan: boolean
  package_discount_enabled: boolean
  plan_sessions_per_week: number | null
}

export type PackRow = {
  id: string
  service_id?: string
  sessions: number
  total_cents: number
  active: boolean
  sort: number
}

export const toPack = (p: PackRow): ServicePack => ({
  id: p.id,
  sessions: p.sessions,
  totalCents: Number(p.total_cents),
  active: p.active,
  sort: p.sort,
})

function fail(what: string, error: { message: string }): never {
  throw new Error(`Vendas: falha ao ler ${what}: ${error.message}`)
}

export async function loadSaleOptions(
  db: AppSupabaseClient,
  org: ActiveOrg,
  can: { schedule: boolean; createPatient: boolean; manageLists: boolean },
): Promise<SaleOptions> {
  const today = todayIn(org.timezone)
  const permissions = await getMyPermissions()
  const [
    services,
    methods,
    directory,
    rooms,
    channels,
    insurances,
    tm,
    packs,
    priced,
    serviceProfessionals,
    hours,
    holidays,
  ] = await Promise.all([
    db
      .from('services')
      .select(
        'id, name, duration_min, is_group_class, sells_package, sells_plan, package_discount_enabled, plan_sessions_per_week',
      )
      .eq('organization_id', org.id)
      .eq('status', 'active')
      .order('name'),
    db
      .from('org_payment_methods')
      .select('method_key, accepted, name')
      .eq('organization_id', org.id),
    db.rpc('org_directory', { p_org: org.id }),
    db
      .from('rooms')
      .select('id, name')
      .eq('organization_id', org.id)
      .is('archived_at', null)
      .order('name'),
    can.createPatient
      ? db
          .from('lead_channels')
          .select('id, default_key, name, archived_at')
          .eq('organization_id', org.id)
          .order('name')
      : null,
    can.createPatient
      ? db.from('insurances').select('id, name, active').eq('organization_id', org.id).order('name')
      : null,
    getTranslations('paymentMethods'),
    db
      .from('service_packs')
      .select('id, service_id, sessions, active, sort')
      .eq('organization_id', org.id)
      .eq('active', true),
    // Os preços não saem das tabelas de serviço (1.43): quem cria venda tem sales.finance_view.
    db.rpc('service_price_list', { p_org: org.id }),
    db.from('service_professionals').select('service_id, user_id').eq('organization_id', org.id),
    db
      .from('business_hours')
      .select('weekday, is_open, opens_at, closes_at')
      .eq('organization_id', org.id),
    db
      .from('clinic_holidays')
      .select('kind, holiday_key, name, month, day')
      .eq('organization_id', org.id),
  ])
  if (services.error) fail('os serviços', services.error)
  if (priced.error) fail('os preços', priced.error)
  if (packs.error) fail('os packs', packs.error)
  if (hours.error) fail('o horário de funcionamento', hours.error)
  if (holidays.error) fail('os feriados', holidays.error)
  if (serviceProfessionals.error) fail('quem faz cada serviço', serviceProfessionals.error)
  const listed = (serviceProfessionals.data ?? []) as { service_id: string; user_id: string }[]
  const priceRows = priced.data ?? []
  const packRows: PackRow[] = (packs.data ?? []).map((p) => ({
    ...p,
    total_cents: Number(priceRows.find((x) => x.kind === 'pack' && x.pack_id === p.id)?.cents ?? 0),
  }))
  if (methods.error) fail('as formas de pagamento', methods.error)
  if (directory.error) fail('a equipe', directory.error)
  if (rooms.error) fail('as salas', rooms.error)
  if (channels?.error) fail('os canais', channels.error)
  if (insurances?.error) fail('os convênios', insurances.error)

  // Colega sem nome: texto de reserva (o banco não manda parte do e-mail sem "Ver equipe").
  const people = (
    await withMemberNames(
      directory.data as {
        user_id: string
        display_name: string | null
        collaborator_type: string
        status: string
      }[],
    )
  ).filter((d) => d.status === 'active')

  return {
    services: ((services.data ?? []) as ServiceRow[]).map((s) => ({
      id: s.id,
      name: s.name,
      durationMin: s.duration_min,
      isGroupClass: s.is_group_class,
      singlePriceCents: Number(
        priceRows.find((x) => x.kind === 'single' && x.service_id === s.id)?.cents ?? 0,
      ),
      packageDiscountEnabled: s.package_discount_enabled,
      sellsPackage: s.sells_package,
      sellsPlan: s.sells_plan,
      planSessionsPerWeek: s.plan_sessions_per_week,
      tiers: priceRows
        .filter((x) => x.kind === 'tier' && x.service_id === s.id)
        .map((x) => ({ minQty: x.min_qty ?? 0, unitCents: Number(x.cents) })),
      terms: priceRows
        .filter((x) => x.kind === 'plan' && x.service_id === s.id)
        .map((x) => ({ months: x.months ?? 0, monthlyPriceCents: Number(x.cents) }))
        .sort((a, b) => a.months - b.months),
      packs: packRows
        .filter((x) => x.service_id === s.id)
        .map(toPack)
        .sort((a, b) => a.sort - b.sort || a.sessions - b.sessions),
      professionalRows: {
        professionals: listed
          .filter((x) => x.service_id === s.id)
          .map((x) => ({ userId: x.user_id })),
      },
    })),
    methods: clinicPaymentMethods(org.country, methods.data ?? [])
      .filter((m) => m.accepted)
      .map((m) => ({
        key: m.key,
        label: m.name ?? tm(m.key as Parameters<typeof tm>[0]),
        accepted: true,
      })),
    professionals: people
      .filter((d) => d.collaborator_type === 'health_professional')
      .map((d) => ({ id: d.user_id, name: d.display_name })),
    rooms: ((rooms.data ?? []) as { id: string; name: string }[]).map((r) => ({
      id: r.id,
      name: r.name,
    })),
    members: people.map((d) => ({ id: d.user_id, name: d.display_name })),
    currentUserId: (await getSessionUser())?.id ?? null,
    today,
    tz: org.timezone,
    closedDays: closedDaysBetween(
      addDaysTo(today, -31),
      addDaysTo(today, 1100),
      org.country,
      (hours.data ?? []) as BusinessHours[],
      (holidays.data ?? []) as ClinicHolidayRow[],
    ),
    money: { currency: org.currency, locale: org.locale },
    canSchedule: can.schedule,
    canFirstPaid: permissions.has('sales.first_paid'),
    canEditServices: permissions.has('clinic_settings.services_edit'),
    patientForm: can.createPatient
      ? {
          country: org.country,
          today,
          channels: sortChannels((channels?.data ?? []) as LeadChannel[]),
          insurances: (insurances?.data ?? []) as Insurance[],
          canManageLists: can.manageLists,
        }
      : null,
  }
}
