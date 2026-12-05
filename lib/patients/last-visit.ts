// Dias civis entre a última visita e agora, no fuso da clínica.
import { localParts } from '../agenda/range'

const DAY_MS = 24 * 60 * 60 * 1000

// Número de dias do dia civil, em UTC, só para subtrair (não depende do fuso da máquina).
function civilDayNumber(day: string): number {
  const [year, month, date] = day.split('-').map(Number)
  return Date.UTC(year, month - 1, date) / DAY_MS
}

/** Quantos DIAS CIVIS, no fuso da clínica, separam o instante de `now`. */
export function daysSince(instant: Date, now: Date, tz: string): number | null {
  if (!(instant instanceof Date) || !(now instanceof Date)) return null
  if (!Number.isFinite(instant.getTime()) || !Number.isFinite(now.getTime())) return null
  const days = civilDayNumber(localParts(now, tz).day) - civilDayNumber(localParts(instant, tz).day)
  return days < 0 ? null : days
}
