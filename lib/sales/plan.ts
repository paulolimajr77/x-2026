// Plano mensal vendido (doc 12 §63): o período e quantas sessões ele tem. Módulo puro. Datas são
// dias civis ('AAAA-MM-DD').
import { isoWeekday } from '@/lib/clinic/holidays'
import { addDaysTo, addMonthsClamped, daysBetween } from '@/lib/finance/recurrence'

/** O fim do período é o início mais os meses, menos um dia (01/12 por 1 mês: 31/12). */
export function planPeriod(startISO: string, months: number): { start: string; end: string } {
  if (!Number.isInteger(months) || months < 1 || months > 12) {
    throw new RangeError(`invalid_months: ${months}`)
  }
  return { start: startISO, end: addDaysTo(addMonthsClamped(startISO, months), -1) }
}

/** Sessões de uma duração por semanas completas ("cerca de": o número certo depende dos dias escolhidos). */
export const planSessionsApprox = (perWeek: number, months: number): number =>
  perWeek * Math.floor((months * 365) / 12 / 7)

/**
 * Sessões do período (1.42): cada horário fixo escolhido conta quantas vezes o seu dia da semana
 * cai de verdade entre o início e o fim (os dois contam); o que falta para chegar às vezes por
 * semana conta como semanas completas. Sem horário escolhido, vezes por semana x semanas completas.
 * Dias da semana ISO (1 = segunda ... 7 = domingo); repetido = dois horários no mesmo dia.
 */
export function planSessionCount(
  perWeek: number,
  startISO: string,
  endISO: string,
  weekdays: readonly number[] = [],
): number {
  if (!Number.isInteger(perWeek) || perWeek < 1) {
    throw new RangeError(`invalid_per_week: ${perWeek}`)
  }
  if (weekdays.length > perWeek || weekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) {
    throw new RangeError(`invalid_weekdays: ${weekdays.join(',')}`)
  }
  const days = daysBetween(startISO, endISO) + 1
  if (days < 1) throw new RangeError(`invalid_period: ${startISO} - ${endISO}`)
  const weeks = Math.floor(days / 7)
  const first = isoWeekday(startISO)
  // O dia da semana d aparece nas `days % 7` primeiras posições a partir do início, uma vez a mais.
  const occurrences = (d: number) => weeks + ((d - first + 7) % 7 < days % 7 ? 1 : 0)
  return weekdays.reduce((sum, d) => sum + occurrences(d), 0) + (perWeek - weekdays.length) * weeks
}
