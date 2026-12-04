// Plano mensal vendido (doc 12 §63): o período e quantas sessões ele tem. Módulo puro. Datas são
// dias civis ('AAAA-MM-DD').
import { addDaysTo, addMonthsClamped, daysBetween } from '@/lib/finance/recurrence'

/** O fim do período é o início mais os meses, menos um dia (01/12 por 1 mês: 31/12). */
export function planPeriod(startISO: string, months: number): { start: string; end: string } {
  if (!Number.isInteger(months) || months < 1 || months > 12) {
    throw new RangeError(`invalid_months: ${months}`)
  }
  return { start: startISO, end: addDaysTo(addMonthsClamped(startISO, months), -1) }
}

/** Sessões do período: vezes por semana x semanas (arredondando para cima), contando os dois dias. */
export function planSessionCount(perWeek: number, startISO: string, endISO: string): number {
  if (!Number.isInteger(perWeek) || perWeek < 1) {
    throw new RangeError(`invalid_per_week: ${perWeek}`)
  }
  const days = daysBetween(startISO, endISO) + 1
  if (days < 1) throw new RangeError(`invalid_period: ${startISO} - ${endISO}`)
  return perWeek * Math.ceil(days / 7)
}
