// Dias em que a clínica está fechada (feriado ou dia da semana sem expediente) numa janela de dias:
// o que a Nova venda usa para não marcar sessão nesses dias (1.42). Módulo puro; a regra é a de
// isClinicClosed, a mesma dos avisos da agenda.
import {
  effectiveHolidays,
  isClinicClosed,
  type BusinessHours,
  type ClinicHolidayRow,
  type EffectiveHoliday,
} from '@/lib/clinic/holidays'
import type { CountryCode } from '@/lib/country'
import { addDaysTo, daysBetween } from '@/lib/finance/recurrence'

/** Os dias civis fechados de `fromISO` a `toISO` (os dois contam), em ordem. */
export function closedDaysBetween(
  fromISO: string,
  toISO: string,
  country: CountryCode,
  hours: BusinessHours[],
  holidayRows: ClinicHolidayRow[],
): string[] {
  const total = daysBetween(fromISO, toISO) + 1
  const years = new Set<number>()
  for (const day of [fromISO, toISO]) years.add(Number(day.slice(0, 4)))
  for (let y = Math.min(...years); y <= Math.max(...years); y += 1) years.add(y)
  const holidays: EffectiveHoliday[] = [...years].flatMap((y) =>
    effectiveHolidays(country, y, holidayRows),
  )
  const closed: string[] = []
  for (let i = 0; i < total; i += 1) {
    const day = addDaysTo(fromISO, i)
    if (isClinicClosed(day, hours, holidays).closed) closed.push(day)
  }
  return closed
}
