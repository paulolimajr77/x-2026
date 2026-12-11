// SÓ SERVIDOR. O que o painel "Agendar atendimento" precisa para desenhar o formulário, lido com
// o cliente da sessão e SEMPRE filtrado pela clínica ativa conferida no servidor (a RLS confere
// de novo). O servidor e o banco conferem tudo de novo ao gravar.
import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { MethodOption, Money } from '@/components/finance/shared'
import { todayIn } from '@/lib/dates'
import { loadBookingPayment, type BookingPaymentRule } from '@/lib/agenda/booking-payment'
import { loadMethodOptions } from '@/lib/finance/options'
import { sortChannels, type Insurance, type LeadChannel } from '@/lib/patients/schema'
import type { PermissionGrant } from '@/lib/permissions/check'
import type { PermissionKey } from '@/lib/permissions/catalog'
import type { SalePatientForm, SalePerson } from '@/lib/sales/read'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import { withMemberNames } from '@/lib/team/member-name'

export type ScheduleService = {
  id: string
  name: string
  durationMin: number
  /** Preço avulso do serviço; nulo = o serviço não tem. */
  singlePriceCents: number | null
  /** Vende-se só em pacote ou plano (sem avulso): sem venda, o Agendar avisa e oferece vender (1.10c). */
  packageOnly: boolean
  /** Vende-se avulso (1.42-l): decide a lista de serviço da marcação avulsa. */
  sellsSingle: boolean
  /** Quem faz o serviço (1.10d); nulo = todos os profissionais. */
  professionalIds: string[] | null
}

export type ScheduleOptions = {
  services: ScheduleService[]
  /** Quem pode receber o atendimento (com "só os meus", só a própria pessoa). */
  professionals: SalePerson[]
  rooms: SalePerson[]
  today: string
  money: Money
  /** Pode lançar já como Realizado, Desmarcado ou Falta. */
  canSetStatus: boolean
  /** Pode vender pacote a partir do Agendar ("Vender pacote"). */
  canSell: boolean
  /** Pode mudar o preço do avulso, com justificativa (1.32-I). */
  canOverridePrice: boolean
  /** Pode marcar como Cortesia (1.32, agenda.courtesy); sem isso a opção some. */
  canCourtesy: boolean
  /** Vê valores (finance.view ou patients.finance_view): sem isso o valor só leitura some (1.32-I). */
  seeMoney: boolean
  patientForm: SalePatientForm | null
  /** Pagamento para marcar (1.35); só no Agendar (agenda.create). */
  booking?: {
    rule: BookingPaymentRule
    canBookWithoutPayment: boolean
    methods: MethodOption[]
    timezone: string
  }
}

/** Quem faz o serviço (lista vazia = todos). */
function professionalIdsOf(
  rows: readonly { service_id: string; user_id: string }[],
  serviceId: string,
): string[] | null {
  const mine = rows.filter((r) => r.service_id === serviceId)
  return mine.length === 0 ? null : mine.map((r) => r.user_id)
}

function fail(what: string, error: { message: string }): never {
  throw new Error(`Agendar: falha ao ler ${what}: ${error.message}`)
}

/**
 * Nulo = quem vê a tela não tem a permissão pedida (agendar; no painel do atendimento, editar). O
 * alcance dela decide quais profissionais aparecem.
 */
export async function loadScheduleOptions(
  db: AppSupabaseClient,
  org: ActiveOrg,
  userId: string,
  grants: ReadonlyMap<PermissionKey, PermissionGrant>,
  permission: 'agenda.create' | 'agenda.edit' = 'agenda.create',
): Promise<ScheduleOptions | null> {
  const grant = grants.get(permission)
  if (!grant) return null
  const createPatient = permission === 'agenda.create' && grants.has('patients.create')
  // O preço de tabela só sai pela função, para quem vê valores (1.43).
  const seeMoney = grants.has('finance.view') || grants.has('patients.finance_view')
  const today = todayIn(org.timezone)
  const [services, directory, rooms, channels, insurances, serviceProfessionals, prices] =
    await Promise.all([
      db
        .from('services')
        .select('id, name, duration_min, sells_single, sells_package, sells_plan')
        .eq('organization_id', org.id)
        .eq('status', 'active')
        .order('name'),
      db.rpc('org_directory', { p_org: org.id }),
      db
        .from('rooms')
        .select('id, name')
        .eq('organization_id', org.id)
        .is('archived_at', null)
        .order('name'),
      createPatient
        ? db
            .from('lead_channels')
            .select('id, default_key, name, archived_at')
            .eq('organization_id', org.id)
            .order('name')
        : null,
      createPatient
        ? db
            .from('insurances')
            .select('id, name, active')
            .eq('organization_id', org.id)
            .order('name')
        : null,
      db.from('service_professionals').select('service_id, user_id').eq('organization_id', org.id),
      seeMoney ? db.rpc('service_price_list', { p_org: org.id }) : null,
    ])
  if (services.error) fail('os serviços', services.error)
  if (directory.error) fail('a equipe', directory.error)
  if (rooms.error) fail('as salas', rooms.error)
  if (channels?.error) fail('os canais', channels.error)
  if (insurances?.error) fail('os convênios', insurances.error)
  if (serviceProfessionals.error) fail('quem faz cada serviço', serviceProfessionals.error)
  if (prices?.error) fail('os preços', prices.error)
  const singlePrice = new Map(
    (prices?.data ?? []).filter((p) => p.kind === 'single').map((p) => [p.service_id, p.cents]),
  )
  const listed = (serviceProfessionals.data ?? []) as { service_id: string; user_id: string }[]

  // Colega sem nome: texto de reserva (o banco não manda parte do e-mail sem "Ver equipe").
  const professionals = (
    await withMemberNames(
      directory.data as {
        user_id: string
        display_name: string | null
        collaborator_type: string
        status: string
      }[],
    )
  )
    .filter((d) => d.status === 'active' && d.collaborator_type === 'health_professional')
    .filter((d) => grant.scope === 'team' || d.user_id === userId)
    .map((d) => ({ id: d.user_id, name: d.display_name }))
  const status = grants.get('agenda.change_status')
  const booking =
    permission === 'agenda.create'
      ? {
          rule: await loadBookingPayment(db, org.id),
          canBookWithoutPayment: grants.has('agenda.book_without_payment'),
          methods: await loadMethodOptions(db, org),
          timezone: org.timezone,
        }
      : undefined

  return {
    services: (
      (services.data ?? []) as {
        id: string
        name: string
        duration_min: number
        sells_single: boolean
        sells_package: boolean
        sells_plan: boolean
      }[]
    ).map((s) => ({
      id: s.id,
      name: s.name,
      durationMin: s.duration_min,
      singlePriceCents: s.sells_single ? (singlePrice.get(s.id) ?? null) : null,
      packageOnly: (s.sells_package || s.sells_plan) && !s.sells_single,
      sellsSingle: s.sells_single,
      professionalIds: professionalIdsOf(listed, s.id),
    })),
    professionals,
    rooms: (rooms.data ?? []) as SalePerson[],
    today,
    money: { currency: org.currency, locale: org.locale },
    canSetStatus: status?.level === 'free',
    canSell: grants.has('sales.create'),
    canOverridePrice: grants.has('agenda.price_override'),
    canCourtesy: grants.has('agenda.courtesy'),
    seeMoney,
    booking,
    patientForm: createPatient
      ? {
          country: org.country,
          today,
          channels: sortChannels((channels?.data ?? []) as LeadChannel[]),
          insurances: (insurances?.data ?? []) as Insurance[],
          canManageLists: grants.has('clinic_settings.profile_edit'),
        }
      : null,
  }
}
