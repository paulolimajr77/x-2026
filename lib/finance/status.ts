// Situação de um lançamento e o mês da tela. Módulo puro. "Hoje" é sempre o da clínica.
import { TZDate } from '@date-fns/tz'
import { todayIn } from '@/lib/dates'
import { addMonthsClamped } from './recurrence'

export { todayIn }

export type EntryStatus = 'pending' | 'paid'
export type EntryState = 'paid' | 'overdue' | 'due_today' | 'upcoming'

export function entryState(
  entry: { status: EntryStatus; dueDate: string },
  todayISO: string,
): EntryState {
  if (entry.status === 'paid') return 'paid'
  if (entry.dueDate < todayISO) return 'overdue'
  return entry.dueDate === todayISO ? 'due_today' : 'upcoming'
}

/** 'AAAA-MM' de um dia civil. */
export const monthOf = (dayISO: string) => dayISO.slice(0, 7)

/** O mês pedido no endereço (?mes=AAAA-MM); qualquer outra coisa vira o mês de hoje. */
export function readMonth(value: string | string[] | undefined, todayISO: string): string {
  return typeof value === 'string' && /^(19[7-9]\d|2[01]\d\d)-(0[1-9]|1[0-2])$/.test(value)
    ? value
    : monthOf(todayISO)
}

export const shiftMonth = (month: string, by: number) =>
  monthOf(addMonthsClamped(`${month}-01`, by))

/**
 * O instante gravado em paid_at a partir do dia escolhido: se o dia é hoje na clínica, agora;
 * senão, o meio-dia da clínica naquele dia (nunca muda de dia na leitura).
 */
export function paidAtFor(dayISO: string, timeZone: string, now: Date = new Date()): string {
  if (dayISO === todayIn(timeZone, now)) return now.toISOString()
  const [year, month, day] = dayISO.split('-').map(Number)
  return new Date(new TZDate(year, month - 1, day, 12, 0, timeZone).getTime()).toISOString()
}
