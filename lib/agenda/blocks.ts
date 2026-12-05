// Repetição de bloqueio de agenda (tarefa 1.17). Módulo puro (sem servidor, sem estado).
// 'AAAA-MM-DD' é dia civil; 'HH:MM' é hora local da clínica; o resultado sai em instantes (UTC).
import { TZDate } from '@date-fns/tz'
import { isoWeekday } from '@/lib/clinic/holidays'

export const MAX_BLOCK_OCCURRENCES = 366

export type BlockRepetition = {
  /** Dias da semana ISO: 1 = segunda … 7 = domingo. */
  weekdays: number[]
  /** 'HH:MM', hora local da clínica. */
  from: string
  to: string
  /** 'AAAA-MM-DD', os dois incluídos. */
  startDate: string
  endDate: string
}

type CivilDay = { year: number; month: number; day: number }

/** A repetição já validada e convertida em números. */
type Repetition = {
  weekdays: number[]
  fromMin: number
  toMin: number
  start: CivilDay
  /** Primeiro dia do período em dias desde a época UTC (só para contar dias). */
  startTime: number
  endTime: number
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const MS_PER_DAY = 86_400_000

const pad = (n: number) => String(n).padStart(2, '0')

const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0

/** 'AAAA-MM-DD' de um dia que existe; qualquer outra coisa vira null. */
function parseDay(value: string): CivilDay | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12) return null
  const lastDay = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1]
  if (day < 1 || day > lastDay) return null
  return { year, month, day }
}

/** 'HH:MM' exato (dois dígitos cada) → minutos desde a meia-noite; senão null. */
function parseClock(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value)
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) return null
  return hours * 60 + minutes
}

const dayKey = (day: CivilDay) => `${day.year}-${pad(day.month)}-${pad(day.day)}`

/** O dia civil de um instante em dias desde a época, contando em UTC (sem fuso). */
function civilFromTime(time: number): CivilDay {
  const date = new Date(time)
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  }
}

function validate(r: BlockRepetition): Repetition {
  // Dias repetidos contam uma vez só e a ordem não importa.
  const weekdays = [...new Set(r.weekdays)]
  if (weekdays.length === 0) throw new Error('invalid_repetition')
  if (weekdays.some((weekday) => !Number.isInteger(weekday) || weekday < 1 || weekday > 7)) {
    throw new Error('invalid_repetition')
  }

  const fromMin = parseClock(r.from)
  const toMin = parseClock(r.to)
  // Bloqueio não atravessa a meia-noite: from < to sempre.
  if (fromMin === null || toMin === null || fromMin >= toMin) {
    throw new Error('invalid_repetition')
  }

  const start = parseDay(r.startDate)
  const end = parseDay(r.endDate)
  if (!start || !end) throw new Error('invalid_repetition')
  if (r.endDate < r.startDate) throw new Error('invalid_repetition')

  return {
    weekdays,
    fromMin,
    toMin,
    start,
    startTime: Date.UTC(start.year, start.month - 1, start.day),
    endTime: Date.UTC(end.year, end.month - 1, end.day),
  }
}

/** Conta sem montar a lista de dias: semanas inteiras mais o resto no começo do período. */
function occurrenceCount(rep: Repetition): number {
  const totalDays = Math.floor((rep.endTime - rep.startTime) / MS_PER_DAY) + 1
  const fullWeeks = Math.floor(totalDays / 7)
  const rest = totalDays % 7
  const firstWeekday = isoWeekday(dayKey(rep.start))
  const wanted = new Set(rep.weekdays)

  let extra = 0
  for (let offset = 0; offset < rest; offset++) {
    const weekday = ((firstWeekday - 1 + offset) % 7) + 1
    if (wanted.has(weekday)) extra += 1
  }
  return fullWeeks * wanted.size + extra
}

/** Quantos dias do período caem num dos dias da semana. Não depende do fuso. */
export function countBlockOccurrences(r: BlockRepetition): number {
  return occurrenceCount(validate(r))
}

/** As ocorrências em instantes (UTC), em ordem de início. */
export function expandBlockRepetition(
  r: BlockRepetition,
  tz: string,
): { startsAt: Date; endsAt: Date }[] {
  const rep = validate(r)
  // O limite vale antes de qualquer ocorrência ser criada.
  if (occurrenceCount(rep) > MAX_BLOCK_OCCURRENCES) throw new Error('too_many_occurrences')

  const wanted = new Set(rep.weekdays)
  const fromHours = Math.floor(rep.fromMin / 60)
  const fromMinutes = rep.fromMin % 60
  const toHours = Math.floor(rep.toMin / 60)
  const toMinutes = rep.toMin % 60

  const occurrences: { startsAt: Date; endsAt: Date }[] = []
  for (let time = rep.startTime; time <= rep.endTime; time += MS_PER_DAY) {
    const day = civilFromTime(time)
    if (!wanted.has(isoWeekday(dayKey(day)))) continue

    const startsAt = new Date(
      new TZDate(day.year, day.month - 1, day.day, fromHours, fromMinutes, tz).getTime(),
    )
    const endsAt = new Date(
      new TZDate(day.year, day.month - 1, day.day, toHours, toMinutes, tz).getTime(),
    )
    // Início numa hora que não existe e fim logo depois do salto: fim antes do início, pula.
    if (endsAt.getTime() <= startsAt.getTime()) continue
    occurrences.push({ startsAt, endsAt })
  }

  return occurrences.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
}
