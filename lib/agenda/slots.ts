// O que há de errado com um horário. Módulo puro. REFUSED_ISSUES se recusa sempre (1.48, ORDENS 43 e
// 45; o banco também recusa); o resto é AVISO (a recepção pode "Agendar mesmo assim"); para a IA
// tudo é trava. A lotação da sala não entra aqui: é do banco.
import { localParts } from './range'
import {
  isClinicClosed,
  isoWeekday,
  type BusinessHours,
  type EffectiveHoliday,
} from '@/lib/clinic/holidays'

/** 'pending_payment' = Aguardando pagamento (1.35): guarda o horário como o Agendado. */
export type AppointmentStatus = 'scheduled' | 'pending_payment' | 'done' | 'cancelled' | 'no_show'

export type SlotIssue =
  | 'clinic_closed'
  | 'holiday'
  | 'outside_hours'
  | 'professional_off'
  | 'professional_busy'
  | 'blocked'
  /** A clínica não tem nenhum horário cadastrado: não dá para recusar o que ninguém configurou. */
  | 'hours_unset'

const REFUSED_ISSUES: ReadonlySet<SlotIssue> = new Set<SlotIssue>([
  'professional_off',
  'outside_hours',
  'clinic_closed',
  'blocked',
])

export const isRefused = (issue: SlotIssue) => REFUSED_ISSUES.has(issue)
export const refuses = (issues: SlotIssue[]) => issues.some(isRefused)

export type ExistingAppt = {
  startsAt: Date
  endsAt: Date
  professionalId: string
  serviceId: string
  status: AppointmentStatus
}

/** Bloqueio de agenda de um profissional (a tabela entra na tarefa 1.17). */
export type Block = { startsAt: Date; endsAt: Date; professionalId: string }

export type SlotInput = {
  startsAt: Date
  durationMin: number
  professionalId: string
  serviceId: string
}

export type SlotContext = {
  tz: string
  hours: BusinessHours[]
  holidays: EffectiveHoliday[]
  /** Sem o próprio atendimento, quando se está remarcando. */
  existing: ExistingAppt[]
  blocks: Block[]
  /** Serviços marcados como aula em grupo. */
  groupServiceIds: Set<string>
  /** Períodos por profissional. Chave ausente = só o horário da clínica; vazia = não atende. */
  professionalHours?: Record<string, ProfessionalPeriod[]>
}

export type ProfessionalPeriod = { weekday: number; opens_at: string; closes_at: string }

/** 'HH:MM' ou 'HH:MM:SS' em minutos. */
const toMinutes = (time: string) => {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

function outsideHours(startsAt: Date, endsAt: Date, tz: string, hours: BusinessHours[]): boolean {
  const start = localParts(startsAt, tz)
  const day = hours.find((h) => h.weekday === isoWeekday(start.day))
  // Dia sem expediente já é "clínica fechada".
  if (!day?.is_open || !day.opens_at || !day.closes_at) return false
  const end = localParts(endsAt, tz)
  return (
    start.minutes < toMinutes(day.opens_at) ||
    end.day !== start.day ||
    end.minutes > toMinutes(day.closes_at)
  )
}

export const professionalPeriodsOn = (periods: ProfessionalPeriod[], weekday: number) =>
  periods.filter((p) => p.weekday === weekday)

/** Cabe inteiro num único período do dia (bordas incluídas). */
export const fitsPeriods = (
  periods: ProfessionalPeriod[],
  weekday: number,
  startMin: number,
  endMin: number,
): boolean =>
  professionalPeriodsOn(periods, weekday).some(
    (p) => startMin >= toMinutes(p.opens_at) && endMin <= toMinutes(p.closes_at),
  )

function professionalOff(
  startsAt: Date,
  endsAt: Date,
  tz: string,
  periods: ProfessionalPeriod[],
): boolean {
  const start = localParts(startsAt, tz)
  const end = localParts(endsAt, tz)
  return (
    end.day !== start.day ||
    !fitsPeriods(periods, isoWeekday(start.day), start.minutes, end.minutes)
  )
}

export function slotIssues(input: SlotInput, ctx: SlotContext): SlotIssue[] {
  const { startsAt, professionalId, serviceId } = input
  const endsAt = new Date(startsAt.getTime() + input.durationMin * 60_000)
  const { day } = localParts(startsAt, ctx.tz)
  const overlaps = (other: { startsAt: Date; endsAt: Date }) =>
    startsAt < other.endsAt && other.startsAt < endsAt

  const issues: SlotIssue[] = []
  if (ctx.holidays.some((h) => h.date === day)) issues.push('holiday')
  // Sem os feriados: aqui interessa só o dia da semana.
  if (ctx.hours.length === 0) issues.push('hours_unset')
  else if (isClinicClosed(day, ctx.hours, []).closed) issues.push('clinic_closed')
  const periods = ctx.professionalHours?.[professionalId]
  // Quem tem horário próprio segue só o dele nos dias em que a clínica abre (ORDENS 43).
  if (!periods && outsideHours(startsAt, endsAt, ctx.tz, ctx.hours)) issues.push('outside_hours')

  const busy = ctx.existing.some(
    (a) =>
      a.status !== 'cancelled' &&
      a.professionalId === professionalId &&
      overlaps(a) &&
      !(
        ctx.groupServiceIds.has(serviceId) &&
        a.serviceId === serviceId &&
        a.startsAt.getTime() === startsAt.getTime()
      ),
  )
  if (periods && professionalOff(startsAt, endsAt, ctx.tz, periods)) issues.push('professional_off')
  if (busy) issues.push('professional_busy')
  if (ctx.blocks.some((b) => b.professionalId === professionalId && overlaps(b))) {
    issues.push('blocked')
  }
  return issues
}
