// Feriados. Datas em texto 'AAAA-MM-DD' (dia civil, sem fuso). `key` é a chave do texto em
// messages/*.json › holidays (nunca nome fixo no código).
export type Holiday = { date: string; key: string }

/** Domingo de Páscoa (algoritmo de Meeus/Butcher), em UTC à meia-noite. */
export function easterSunday(year: number): Date {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(Date.UTC(year, month - 1, day))
}

const iso = (d: Date) => d.toISOString().slice(0, 10)

/** Páscoa deslocada em `days` dias. */
export function easterOffset(year: number, days: number): string {
  const d = easterSunday(year)
  d.setUTCDate(d.getUTCDate() + days)
  return iso(d)
}

export const fixed = (year: number, mmdd: string, key: string): Holiday => ({
  date: `${year}-${mmdd}`,
  key,
})

/** Ordena por data. */
export const sortHolidays = (list: Holiday[]): Holiday[] =>
  [...list].sort((x, y) => x.date.localeCompare(y.date))
