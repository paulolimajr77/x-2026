// Períodos da agenda. Módulo puro (sem servidor). Dia = 'AAAA-MM-DD' civil; instantes em UTC;
// "o dia" e "a hora" são sempre os do fuso da clínica (organizations.timezone).
import { TZDate } from '@date-fns/tz'
import { addDays, format, startOfMonth, startOfWeek } from 'date-fns'

/** Visões da agenda (as mesmas de memberships.agenda_default_view, fora 'auto'). */
export const AGENDA_VIEWS = ['day', 'three_days', 'week', 'month', 'rooms'] as const

export type AgendaView = (typeof AGENDA_VIEWS)[number]

const iso = (date: Date) => format(date, 'yyyy-MM-dd')

/** O dia civil como data em UTC (só para contar dias). Data que não existe: RangeError. */
function civil(dayISO: string): TZDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayISO)
  if (match) {
    const date = new TZDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 'UTC')
    if (iso(date) === dayISO) return date
  }
  throw new RangeError(`invalid_day: ${dayISO}`)
}

/** O dia civil e os minutos desde a meia-noite de um instante, no fuso informado. */
export function localParts(instant: Date, tz: string): { day: string; minutes: number } {
  const local = new TZDate(instant.getTime(), tz)
  return { day: iso(local), minutes: local.getHours() * 60 + local.getMinutes() }
}

const HALF_HOUR = 30 * 60 * 1000

/** O primeiro instante do dia no fuso (há fusos em que a meia-noite se repete ou não existe). */
function dayStart(dayISO: string, tz: string): Date {
  const date = civil(dayISO)
  let time = new TZDate(date.getFullYear(), date.getMonth(), date.getDate(), tz).getTime()
  while (localParts(new Date(time - HALF_HOUR), tz).day === dayISO) time -= HALF_HOUR
  return new Date(time)
}

function viewDays(view: AgendaView, anchor: TZDate): string[] {
  const monday = (date: TZDate) => startOfWeek(date, { weekStartsOn: 1 })
  const [first, count] =
    view === 'week'
      ? [monday(anchor), 7]
      : view === 'month'
        ? [monday(startOfMonth(anchor)), 42]
        : [anchor, view === 'three_days' ? 3 : 1]
  return Array.from({ length: count }, (_, i) => iso(addDays(first, i)))
}

/**
 * O período que a visão mostra a partir da data âncora. `from` é incluído e `to` não.
 * Semana de segunda a domingo; mês = grade de 6 semanas começando na segunda; salas = um dia.
 */
export function viewRange(
  view: AgendaView,
  anchorISO: string,
  tz: string,
): { from: Date; to: Date; days: string[] } {
  const days = viewDays(view, civil(anchorISO))
  const after = iso(addDays(civil(days[days.length - 1]), 1))
  return { from: dayStart(days[0], tz), to: dayStart(after, tz), days }
}
