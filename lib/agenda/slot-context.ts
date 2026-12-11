// SÓ SERVIDOR. O que slotIssues precisa para avisar sobre horários: expediente, feriados e os
// atendimentos e bloqueios dos profissionais em volta dos horários pedidos. Lê com o cliente recebido (a RLS
// decide o que a pessoa vê) e SEMPRE filtrado pela clínica.
import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { collectPages } from './view'
import {
  effectiveHolidays,
  type BusinessHours,
  type ClinicHolidayRow,
  type EffectiveHoliday,
} from '@/lib/clinic/holidays'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import type { AppointmentStatus, ProfessionalPeriod, SlotContext } from './slots'

type DbError = { message: string; code?: string }

export type SlotContextResult =
  { ok: true; context: SlotContext; durationMin: number } | { ok: false; error: DbError | null }

type AroundRow = {
  starts_at: string
  ends_at: string
  professional_user_id: string
  service_id: string
  status: string
}
type BlockRow = { starts_at: string; ends_at: string; professional_user_id: string }

/** `ok: false` com erro nulo = o serviço não existe na clínica. */
export async function loadSlotContext(
  client: AppSupabaseClient,
  org: ActiveOrg,
  {
    serviceId,
    professionalIds,
    starts,
    excludeAppointmentId,
  }: {
    serviceId: string
    professionalIds: string[]
    starts: Date[]
    /** Na remarcação, o próprio atendimento (ou, no lote, todos os do lote) não conta como ocupação. */
    excludeAppointmentId?: string | string[]
  },
): Promise<SlotContextResult> {
  const people = [...new Set(professionalIds)]
  const times = starts.map((start) => start.getTime())
  const from = new Date(Math.min(...times) - 24 * 3_600_000)
  const to = new Date(Math.max(...times) + 24 * 3_600_000)
  // Em páginas: venda longa ou repetição de vários profissionais passa de mil linhas.
  const around = collectPages<AroundRow>(async (first, last) => {
    const base = client
      .from('appointments')
      .select('starts_at, ends_at, professional_user_id, service_id, status')
      .eq('organization_id', org.id)
      .in('professional_user_id', people)
      .gte('starts_at', from.toISOString())
      .lt('starts_at', to.toISOString())
    const excluded = [excludeAppointmentId ?? []].flat()
    const { data, error } = await (
      excluded.length === 0
        ? base
        : excluded.length === 1
          ? base.neq('id', excluded[0])
          : base.not('id', 'in', `(${excluded.join(',')})`)
    )
      .order('starts_at')
      .order('id')
      .range(first, last)
    if (error) throw error
    return data as AroundRow[]
  }).then(
    (data) => ({ data, error: null }),
    (error: { message: string; code?: string }) => ({ data: [] as AroundRow[], error }),
  )
  const blocked = collectPages<BlockRow>(async (first, last) => {
    const { data, error } = await client
      .from('agenda_blocks')
      .select('starts_at, ends_at, professional_user_id')
      .eq('organization_id', org.id)
      .in('professional_user_id', people)
      .gt('ends_at', from.toISOString())
      .lt('starts_at', to.toISOString())
      .order('starts_at')
      .order('id')
      .range(first, last)
    if (error) throw error
    return data as BlockRow[]
  }).then(
    (data) => ({ data, error: null }),
    (error: { message: string; code?: string }) => ({ data: [] as BlockRow[], error }),
  )
  const [service, hours, holidays, existing, blocks, schedules, ownHours] = await Promise.all([
    client
      .from('services')
      .select('duration_min, is_group_class')
      .eq('id', serviceId)
      .eq('organization_id', org.id)
      .maybeSingle(),
    client
      .from('business_hours')
      .select('weekday, is_open, opens_at, closes_at')
      .eq('organization_id', org.id),
    client
      .from('clinic_holidays')
      .select('kind, holiday_key, name, month, day')
      .eq('organization_id', org.id),
    around,
    blocked,
    client
      .from('professional_schedules')
      .select('user_id')
      .eq('organization_id', org.id)
      .in('user_id', people),
    client
      .from('professional_hours')
      .select('user_id, weekday, opens_at, closes_at')
      .eq('organization_id', org.id)
      .in('user_id', people),
  ])
  const failure =
    service.error ??
    hours.error ??
    holidays.error ??
    existing.error ??
    blocks.error ??
    schedules.error ??
    ownHours.error
  if (failure) return { ok: false, error: failure }
  const svc = service.data as { duration_min: number; is_group_class: boolean } | null
  if (!svc) return { ok: false, error: null }

  const years = new Set(times.map((time) => new Date(time).getUTCFullYear()))
  for (const year of [...years]) years.add(year - 1).add(year + 1)
  const effective: EffectiveHoliday[] = [...years].flatMap((year) =>
    effectiveHolidays(org.country, year, (holidays.data ?? []) as ClinicHolidayRow[]),
  )
  // Quem tem linha em schedules segue o horário próprio (mesmo sem períodos = não atende); sem linha, o da clínica.
  const professionalHours: Record<string, ProfessionalPeriod[]> = {}
  for (const row of schedules.data ?? []) professionalHours[row.user_id] = []
  for (const row of ownHours.data ?? []) {
    professionalHours[row.user_id]?.push({
      weekday: row.weekday,
      opens_at: row.opens_at,
      closes_at: row.closes_at,
    })
  }
  return {
    ok: true,
    durationMin: svc.duration_min,
    context: {
      tz: org.timezone,
      hours: (hours.data ?? []) as BusinessHours[],
      holidays: effective,
      existing: existing.data.map((a) => ({
        startsAt: new Date(a.starts_at),
        endsAt: new Date(a.ends_at),
        professionalId: a.professional_user_id,
        serviceId: a.service_id,
        status: a.status as AppointmentStatus,
      })),
      blocks: blocks.data.map((b) => ({
        startsAt: new Date(b.starts_at),
        endsAt: new Date(b.ends_at),
        professionalId: b.professional_user_id,
      })),
      groupServiceIds: new Set(svc.is_group_class ? [serviceId] : []),
      professionalHours,
    },
  }
}
