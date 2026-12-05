// Dia civil 'AAAA-MM-DD' e hora 'HH:MM' no fuso da clínica convertidos para o instante (UTC).
// Módulo puro: não lê o relógio nem o fuso da máquina.
import { TZDate } from '@date-fns/tz'
import { localParts } from './range'

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

const MINUTE = 60_000

/** Deslocamentos reais de fuso ficam entre -12:00 e +14:00. */
const MIN_OFFSET = -12 * 60
const MAX_OFFSET = 14 * 60

/** Sondagens do deslocamento em torno da hora de parede: dois dias para cada lado. */
const OFFSET_PROBES = [-48, -36, -24, -12, -6, 0, 6, 12, 24, 36, 48].map(
  (hours) => hours * 60 * MINUTE,
)

const invalidLocalTime = () => new Error('invalid_local_time')

/** O dia existe no calendário? Vale para anos de quatro dígitos, inclusive abaixo de 100. */
function isRealDay(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const probe = new Date(0)
  probe.setUTCFullYear(year, month - 1, day)
  probe.setUTCHours(0, 0, 0, 0)
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  )
}

/** A hora de parede como se fosse UTC: só serve para localizar o instante. */
function wallClockMs(year: number, month: number, day: number, hours: number, minutes: number) {
  const wall = new Date(0)
  wall.setUTCFullYear(year, month - 1, day)
  wall.setUTCHours(hours, minutes, 0, 0)
  return wall.getTime()
}

/** Dia civil 'AAAA-MM-DD' e hora 'HH:MM' no fuso da clínica → instante (UTC). */
export function toUtc(dateISO: string, time: string, tz: string): Date {
  const dateMatch = DATE_PATTERN.exec(dateISO)
  const timeMatch = TIME_PATTERN.exec(time)
  if (!dateMatch || !timeMatch) throw invalidLocalTime()

  const year = Number(dateMatch[1])
  const month = Number(dateMatch[2])
  const day = Number(dateMatch[3])
  const hours = Number(timeMatch[1])
  const minutes = Number(timeMatch[2])
  if (!isRealDay(year, month, day)) throw invalidLocalTime()

  const wallMs = wallClockMs(year, month, day, hours, minutes)
  const targetMin = hours * 60 + minutes
  const isTarget = (instantMs: number) => {
    const local = localParts(new Date(instantMs), tz)
    return local.day === dateISO && local.minutes === targetMin
  }

  // O deslocamento pode ser de fração de hora, então não se supõe o salto: amostra o
  // deslocamento em volta da hora de parede e confere cada candidato pela ida e volta.
  const offsets = new Set<number>()
  for (const probe of OFFSET_PROBES) {
    offsets.add(-new TZDate(wallMs + probe, tz).getTimezoneOffset())
  }

  let earliest: number | null = null
  for (const offset of offsets) {
    const instantMs = wallMs - offset * MINUTE
    if (!isTarget(instantMs)) continue
    if (earliest === null || instantMs < earliest) earliest = instantMs
  }
  if (earliest !== null) return new Date(earliest)

  // Rede de segurança para saltos fora do comum: varre os deslocamentos possíveis, do menor
  // instante para o maior (a hora repetida fica com o primeiro instante).
  for (let offset = MAX_OFFSET; offset >= MIN_OFFSET; offset -= 1) {
    const instantMs = wallMs - offset * MINUTE
    if (isTarget(instantMs)) return new Date(instantMs)
  }
  throw invalidLocalTime()
}
