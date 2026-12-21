// Datas civis ('AAAA-MM-DD'). "Hoje" é sempre o da clínica, no fuso dela.
// Toda data mostrada na tela passa por aqui (trava no eslint).

/** O dia de hoje no fuso informado (ex.: organizations.timezone). */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

/** Desvio do fuso em relação ao UTC (ms) num instante; Intl cuida do horário de verão. */
export function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant))
  const v = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  return (
    Date.UTC(v('year'), v('month') - 1, v('day'), v('hour'), v('minute'), v('second')) - instant
  )
}

// Opções de cada preset: as mesmas que as telas usavam antes de virem para cá.
const PRESETS = {
  short: { dateStyle: 'short' },
  dayMonth: { day: '2-digit', month: '2-digit' },
  dayMonthYear: { day: '2-digit', month: '2-digit', year: 'numeric' },
  month: { month: 'long' },
  monthYear: { month: 'long', year: 'numeric' },
  monthShortYear: { month: 'short', year: 'numeric' },
  full: { dateStyle: 'full' },
  weekdayDayMonth: { weekday: 'short', day: 'numeric', month: 'short' },
  weekdayDayMonthTime: {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  },
  time: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  dayMonthTime: { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' },
  dateTime: { dateStyle: 'short', timeStyle: 'short' },
  dateTimeMedium: { dateStyle: 'medium', timeStyle: 'short' },
} satisfies Record<string, Intl.DateTimeFormatOptions>

export type CivilPreset =
  'short' | 'dayMonth' | 'dayMonthYear' | 'month' | 'monthYear' | 'full' | 'weekdayDayMonth'

export type InstantPreset =
  | 'time'
  | 'dayMonth'
  | 'dayMonthYear'
  | 'short'
  | 'dateTime'
  | 'dateTimeMedium'
  | 'weekdayDayMonth'
  | 'monthYear'
  | 'weekdayDayMonthTime'
  | 'dayMonthTime'
  | 'monthShortYear'

/** Dia civil 'AAAA-MM-DD' (ou mês 'AAAA-MM'), formatado em UTC para não mudar de dia. */
export function formatCivilDate(day: string, locale: string, preset: CivilPreset): string {
  const iso = day.length === 7 ? `${day}-01` : day
  return new Intl.DateTimeFormat(locale, { ...PRESETS[preset], timeZone: 'UTC' }).format(
    new Date(`${iso}T00:00:00Z`),
  )
}

/** Instante (timestamptz) no fuso informado. */
export function formatInstant(
  at: Date | string,
  locale: string,
  timeZone: string,
  preset: InstantPreset,
): string {
  return new Intl.DateTimeFormat(locale, { ...PRESETS[preset], timeZone }).format(new Date(at))
}

/** Os 12 nomes de mês, de janeiro a dezembro. */
export function monthNames(locale: string, style: 'long' | 'short'): string[] {
  const format = new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' })
  return Array.from({ length: 12 }, (_, i) => format.format(new Date(Date.UTC(2027, i, 15))))
}

/** "ontem", "há 3 dias"… (numeric 'auto'). */
export function formatRelative(
  value: number,
  unit: Intl.RelativeTimeFormatUnit,
  locale: string,
): string {
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(value, unit)
}
