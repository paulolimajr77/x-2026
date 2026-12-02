// Feriados da clínica e "clínica fechada?" (tarefa 1.3). Módulo puro (sem servidor).
// Feriado = dia civil 'AAAA-MM-DD'; nunca depende de fuso.
import { getCountryConfig, type CountryCode } from '@/lib/country'

export type HolidayKind = 'national_off' | 'suggested_on' | 'custom'

/** Linha de public.clinic_holidays (só o que a regra usa). */
export type ClinicHolidayRow = {
  kind: HolidayKind
  holiday_key: string | null
  name: string | null
  month: number | null
  day: number | null
}

export type EffectiveHoliday = {
  date: string
  kind: 'national' | 'suggested' | 'custom'
  key?: string
  name?: string
}

/** Linha de public.business_hours. weekday ISO: 1 = segunda ... 7 = domingo. */
export type BusinessHours = {
  weekday: number
  is_open: boolean
  opens_at: string | null
  closes_at: string | null
}

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** Dia civil existe? (29/02 só em ano bissexto; 30/02 nunca.) */
export function isValidDay(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12) return false
  if (day < 1 || day > DAYS_IN_MONTH[month - 1]) return false
  if (month === 2 && day === 29) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  return true
}

const pad = (n: number) => String(n).padStart(2, '0')

/**
 * Feriados que valem para a clínica num ano: nacionais do país menos os "tirados"
 * (national_off), mais os sugeridos ligados (suggested_on), mais os próprios (custom).
 * Ordenado por data.
 */
export function effectiveHolidays(
  country: CountryCode,
  year: number,
  rows: ClinicHolidayRow[],
): EffectiveHoliday[] {
  const config = getCountryConfig(country)
  const off = new Set(rows.filter((r) => r.kind === 'national_off').map((r) => r.holiday_key))
  const on = new Set(rows.filter((r) => r.kind === 'suggested_on').map((r) => r.holiday_key))

  const list: EffectiveHoliday[] = [
    ...config
      .nationalHolidays(year)
      .filter((h) => !off.has(h.key))
      .map((h): EffectiveHoliday => ({ date: h.date, kind: 'national', key: h.key })),
    ...config
      .suggestedHolidays(year)
      .filter((h) => on.has(h.key))
      .map((h): EffectiveHoliday => ({ date: h.date, kind: 'suggested', key: h.key })),
  ]

  for (const r of rows) {
    if (r.kind !== 'custom' || r.month == null || r.day == null) continue
    if (!isValidDay(year, r.month, r.day)) continue
    list.push({
      date: `${year}-${pad(r.month)}-${pad(r.day)}`,
      kind: 'custom',
      ...(r.name ? { name: r.name } : {}),
    })
  }
  return list.sort((a, b) => a.date.localeCompare(b.date))
}

/** Dia da semana ISO (1 = segunda ... 7 = domingo) de um dia civil 'AAAA-MM-DD'. */
export function isoWeekday(dateISO: string): number {
  const [y, m, d] = dateISO.split('-').map(Number)
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 = domingo
  return js === 0 ? 7 : js
}

/** A clínica está fechada neste dia? Feriado vale mais que o horário da semana. */
export function isClinicClosed(
  dateISO: string,
  hours: BusinessHours[],
  holidays: EffectiveHoliday[],
): { closed: boolean; reason?: 'holiday' | 'weekday_closed' } {
  if (holidays.some((h) => h.date === dateISO)) return { closed: true, reason: 'holiday' }
  const day = hours.find((h) => h.weekday === isoWeekday(dateISO))
  if (!day || !day.is_open) return { closed: true, reason: 'weekday_closed' }
  return { closed: false }
}
