// Linhas da agenda (banco) → SlotContext. Módulo puro: a tela (loadSlotContext, com a sessão de quem está
// nela) e o worker da IA (public.agent_slot_context, com a chave de serviço) montam o contexto pelo MESMO
// código. Linha que não se lê (data inválida) lança: quem chama trata como "agenda indisponível" e nunca
// oferece horário (ER-63: na dúvida, ocupa).
import {
  effectiveHolidays,
  type BusinessHours,
  type ClinicHolidayRow,
  type EffectiveHoliday,
} from '@/lib/clinic/holidays'
import type { CountryCode } from '@/lib/country'
import type { AppointmentStatus, ProfessionalPeriod, SlotContext } from './slots'

export type SlotContextRaw = {
  timezone: string
  country: string
  /** Serviço consultado: só a turma muda a regra de ocupação. */
  service: { id: string; isGroupClass: boolean }
  hours: BusinessHours[]
  holidays: ClinicHolidayRow[]
  existing: {
    starts_at: string
    ends_at: string
    professional_user_id: string
    service_id: string
    status: string
  }[]
  blocks: { starts_at: string; ends_at: string; professional_user_id: string }[]
  /** Quem tem horário próprio (mesmo sem períodos = não atende). */
  scheduleUserIds: string[]
  ownHours: { user_id: string; weekday: number; opens_at: string; closes_at: string }[]
}

/** `strict` (a IA): data ilegível lança. A tela segue como sempre foi (Invalid Date não entra na conta). */
function readDate(value: string, strict: boolean): Date {
  const date = new Date(value)
  if (strict && Number.isNaN(date.getTime())) throw new Error('unreadable_agenda_row')
  return date
}

/** `years`: os anos dos horários pedidos; entram também o anterior e o seguinte (virada de ano). */
export function toSlotContext(
  raw: SlotContextRaw,
  years: Iterable<number>,
  strict = false,
): SlotContext {
  const wanted = new Set(years)
  for (const year of [...wanted]) wanted.add(year - 1).add(year + 1)
  const holidays: EffectiveHoliday[] = [...wanted].flatMap((year) =>
    effectiveHolidays(raw.country as CountryCode, year, raw.holidays),
  )
  // Quem tem linha em schedules segue o horário próprio (mesmo sem períodos = não atende); sem linha, o da clínica.
  const professionalHours: Record<string, ProfessionalPeriod[]> = {}
  for (const id of raw.scheduleUserIds) professionalHours[id] = []
  for (const row of raw.ownHours) {
    professionalHours[row.user_id]?.push({
      weekday: row.weekday,
      opens_at: row.opens_at,
      closes_at: row.closes_at,
    })
  }
  return {
    tz: raw.timezone,
    hours: raw.hours,
    holidays,
    existing: raw.existing.map((a) => ({
      startsAt: readDate(a.starts_at, strict),
      endsAt: readDate(a.ends_at, strict),
      professionalId: a.professional_user_id,
      serviceId: a.service_id,
      status: a.status as AppointmentStatus,
    })),
    blocks: raw.blocks.map((b) => ({
      startsAt: readDate(b.starts_at, strict),
      endsAt: readDate(b.ends_at, strict),
      professionalId: b.professional_user_id,
    })),
    groupServiceIds: new Set(raw.service.isGroupClass ? [raw.service.id] : []),
    professionalHours,
  }
}
