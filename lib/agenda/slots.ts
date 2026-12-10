// O que há de errado com um horário. Módulo puro. Na tela é AVISO (a recepção pode "Agendar
// mesmo assim"); para a IA (Onda 2) será trava. A lotação da sala não entra aqui: é do banco.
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
  'clinic_closed' | 'holiday' | 'outside_hours' | 'professional_busy' | 'blocked'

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
}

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

export function slotIssues(input: SlotInput, ctx: SlotContext): SlotIssue[] {
  const { startsAt, professionalId, serviceId } = input
  const endsAt = new Date(startsAt.getTime() + input.durationMin * 60_000)
  const { day } = localParts(startsAt, ctx.tz)
  const overlaps = (other: { startsAt: Date; endsAt: Date }) =>
    startsAt < other.endsAt && other.startsAt < endsAt

  const issues: SlotIssue[] = []
  if (ctx.holidays.some((h) => h.date === day)) issues.push('holiday')
  // Sem os feriados: aqui interessa só o dia da semana.
  if (isClinicClosed(day, ctx.hours, []).closed) issues.push('clinic_closed')
  if (outsideHours(startsAt, endsAt, ctx.tz, ctx.hours)) issues.push('outside_hours')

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
  if (busy) issues.push('professional_busy')
  if (ctx.blocks.some((b) => b.professionalId === professionalId && overlaps(b))) {
    issues.push('blocked')
  }
  return issues
}
