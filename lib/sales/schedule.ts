// "Agendar agora" da venda (doc 12 §4c): os horários fixos da semana viram uma lista de
// atendimentos. Módulo puro. Dia da semana ISO (1 = segunda ... 7 = domingo); a hora é a do fuso
// da clínica.
import { TZDate } from '@date-fns/tz'
import { isoWeekday } from '@/lib/clinic/holidays'
import { addDaysTo } from '@/lib/finance/recurrence'

export type WeeklyRule = { weekday: number; time: string; professionalId: string; roomId?: string }
export type WeeklySlot = { startsAt: Date; professionalId: string; roomId?: string }

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

/**
 * Os `count` primeiros horários das regras, em ordem cronológica, a partir do dia de início
 * (inclusive). Regra inválida ou dia que não existe: RangeError.
 */
export function weeklySlots(
  rules: readonly WeeklyRule[],
  startISO: string,
  count: number,
  tz: string,
): WeeklySlot[] {
  for (const rule of rules) {
    if (!Number.isInteger(rule.weekday) || rule.weekday < 1 || rule.weekday > 7) {
      throw new RangeError(`invalid_weekday: ${rule.weekday}`)
    }
    if (!TIME_RE.test(rule.time)) throw new RangeError(`invalid_time: ${rule.time}`)
  }
  // Valida o dia de início mesmo quando não há nada a gerar.
  addDaysTo(startISO, 0)
  if (rules.length === 0 || count < 1) return []

  const byTime = [...rules].sort((a, b) => a.time.localeCompare(b.time))
  const slots: WeeklySlot[] = []
  // Cada regra cai uma vez por semana: count semanas bastam, mais a semana do dia de início.
  for (let offset = 0; slots.length < count && offset < (count + 1) * 7; offset += 1) {
    const day = addDaysTo(startISO, offset)
    const weekday = isoWeekday(day)
    for (const rule of byTime) {
      if (rule.weekday !== weekday || slots.length >= count) continue
      const [y, m, d] = day.split('-').map(Number)
      const [hh, mm] = rule.time.split(':').map(Number)
      slots.push({
        startsAt: new Date(new TZDate(y, m - 1, d, hh, mm, tz).getTime()),
        professionalId: rule.professionalId,
        ...(rule.roomId ? { roomId: rule.roomId } : {}),
      })
    }
  }
  return slots
}

/** O instante em que o relógio da clínica marca `time` no dia civil `dayISO`. */
export function localInstant(dayISO: string, time: string, tz: string): Date {
  if (!TIME_RE.test(time)) throw new RangeError(`invalid_time: ${time}`)
  addDaysTo(dayISO, 0)
  const [y, m, d] = dayISO.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  return new Date(new TZDate(y, m - 1, d, hh, mm, tz).getTime())
}
