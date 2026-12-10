// "Agendar agora" da venda (doc 12 §4c): os horários fixos da semana viram uma lista de
// atendimentos. Módulo puro. Dia da semana ISO (1 = segunda ... 7 = domingo); a hora é a do fuso
// da clínica.
import { toUtc } from '@/lib/agenda/time'
import { isoWeekday } from '@/lib/clinic/holidays'
import { addDaysTo } from '@/lib/finance/recurrence'

export type WeeklyRule = { weekday: number; time: string; professionalId: string; roomId?: string }
/** `day` e `time` são do relógio da clínica; `startsAt` é nulo quando essa hora não existe (mudança de hora). */
export type WeeklySlot = {
  day: string
  time: string
  startsAt: Date | null
  professionalId: string
  roomId?: string
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

/**
 * Os `count` primeiros horários das regras, em ordem cronológica, a partir do dia de início
 * (inclusive). Regra inválida ou dia que não existe: RangeError. Os dias em `skipDays` (dia
 * fechado) não geram horário: a sessão cai na mesma hora da semana seguinte (1.42).
 */
export function weeklySlots(
  rules: readonly WeeklyRule[],
  startISO: string,
  count: number,
  tz: string,
  skipDays: ReadonlySet<string> = new Set(),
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
  // Cada regra cai uma vez por semana: count semanas bastam, mais a semana do dia de início e
  // mais uma por dia pulado.
  const limit = (count + 1 + skipDays.size) * 7
  for (let offset = 0; slots.length < count && offset < limit; offset += 1) {
    const day = addDaysTo(startISO, offset)
    if (skipDays.has(day)) continue
    const weekday = isoWeekday(day)
    for (const rule of byTime) {
      if (rule.weekday !== weekday || slots.length >= count) continue
      slots.push({
        day,
        time: rule.time,
        startsAt: instantOrNull(day, rule.time, tz),
        professionalId: rule.professionalId,
        ...(rule.roomId ? { roomId: rule.roomId } : {}),
      })
    }
  }
  return slots
}

function instantOrNull(day: string, time: string, tz: string): Date | null {
  try {
    return toUtc(day, time, tz)
  } catch {
    return null
  }
}

/** O instante em que o relógio da clínica marca `time` no dia civil `dayISO`; lança `invalid_local_time` se não existe. */
export function localInstant(dayISO: string, time: string, tz: string): Date {
  if (!TIME_RE.test(time)) throw new RangeError(`invalid_time: ${time}`)
  addDaysTo(dayISO, 0)
  return toUtc(dayISO, time, tz)
}
