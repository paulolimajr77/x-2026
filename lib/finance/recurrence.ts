// Repetição de lançamentos (doc 12 §29b e §48): as datas e os valores de cada ocorrência.
// Módulo puro. Datas são dias civis ('AAAA-MM-DD'); dinheiro, centavos inteiros.
import { addDays, addMonths, format } from 'date-fns'
import { TZDate } from '@date-fns/tz'
import { splitInstallments } from '@/lib/services/pricing'

export const RECURRENCE_INTERVALS = [
  'weekly',
  'biweekly',
  'monthly',
  'bimonthly',
  'quarterly',
  'semiannual',
  'annual',
] as const

export type RecurrenceInterval = (typeof RECURRENCE_INTERVALS)[number]

/** Quantas ocorrências uma repetição fixa cria. */
export const FIXED_COUNTS: Record<RecurrenceInterval, number> = {
  weekly: 52,
  biweekly: 26,
  monthly: 12,
  bimonthly: 6,
  quarterly: 4,
  semiannual: 2,
  annual: 2,
}

/** O máximo que public.create_finance_entries grava de uma vez. */
export const MAX_OCCURRENCES = 60

export type Occurrence = { dueDate: string; amountCents: number; n: number }

const MONTHS_PER: Partial<Record<RecurrenceInterval, number>> = {
  monthly: 1,
  bimonthly: 2,
  quarterly: 3,
  semiannual: 6,
  annual: 12,
}

/** O dia civil como data em UTC (só para contar dias). Data que não existe: RangeError. */
function civil(dayISO: string): TZDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayISO)
  if (match) {
    const date = new TZDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 'UTC')
    if (format(date, 'yyyy-MM-dd') === dayISO) return date
  }
  throw new RangeError(`invalid_day: ${dayISO}`)
}

/** Soma meses mantendo o dia de origem; quando o mês é mais curto, fica no último dia dele. */
export function addMonthsClamped(dateISO: string, months: number): string {
  if (!Number.isInteger(months)) throw new RangeError(`invalid_months: ${months}`)
  return format(addMonths(civil(dateISO), months), 'yyyy-MM-dd')
}

/** Soma dias a um dia civil. */
export const addDaysTo = (dateISO: string, days: number) =>
  format(addDays(civil(dateISO), days), 'yyyy-MM-dd')

/** Dias entre dois dias civis (fim - início). */
export function daysBetween(fromISO: string, toISO: string): number {
  return Math.round((civil(toISO).getTime() - civil(fromISO).getTime()) / 86_400_000)
}

/**
 * Repetição fixa: o mesmo valor em cada ocorrência. As datas contam sempre a partir da primeira
 * (31/01 → 28/02 → 31/03), nunca da anterior.
 */
export function expandFixed(
  first: { dueDate: string; amountCents: number },
  interval: RecurrenceInterval,
): Occurrence[] {
  const months = MONTHS_PER[interval]
  const days = interval === 'weekly' ? 7 : 14
  return Array.from({ length: FIXED_COUNTS[interval] }, (_, i) => ({
    dueDate: months
      ? addMonthsClamped(first.dueDate, i * months)
      : addDaysTo(first.dueDate, i * days),
    amountCents: first.amountCents,
    n: i + 1,
  }))
}

/** Parcelas mensais do total; o centavo que sobra vai na última. Nenhuma parcela é zero. */
export function expandInstallments(
  totalCents: number,
  firstDue: string,
  count: number,
): Occurrence[] {
  if (count > MAX_OCCURRENCES || totalCents < count) {
    throw new RangeError(`invalid_installments: ${totalCents} / ${count}`)
  }
  return splitInstallments(totalCents, count).map((amountCents, i) => ({
    dueDate: addMonthsClamped(firstDue, i),
    amountCents,
    n: i + 1,
  }))
}
