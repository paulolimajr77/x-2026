// Formulário de horários e de "Novo feriado" (tarefa 1.3). Módulo puro: serve às ações de
// servidor e aos testes. Os erros são CHAVES de messages/*.json › hours.errors.*.
import { isValidDay, type BusinessHours } from './holidays'

/** Atalhos de horário do cartão (início, fim). */
export const HOURS_SHORTCUTS: readonly (readonly [string, string])[] = [
  ['07:00', '19:00'],
  ['08:00', '18:00'],
  ['09:00', '18:00'],
  ['08:00', '12:00'],
]

/** Ordem de exibição: segunda (1) a domingo (7). */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** '08:00:00' (coluna time) -> '08:00' (campo de tela). */
export const trimTime = (value: string | null | undefined): string => (value ?? '').slice(0, 5)

export type HoursParse =
  { ok: true; days: BusinessHours[] } | { ok: false; fieldErrors: Record<string, string> }

export function parseHoursForm(form: FormData): HoursParse {
  const fieldErrors: Record<string, string> = {}
  const days: BusinessHours[] = []
  for (const weekday of WEEKDAYS) {
    const open = form.get(`open_${weekday}`)
    if (open !== 'true' && open !== 'false') {
      return { ok: false, fieldErrors: { [`open_${weekday}`]: 'invalidValue' } }
    }
    if (open === 'false') {
      days.push({ weekday, is_open: false, opens_at: null, closes_at: null })
      continue
    }
    const opens = String(form.get(`opens_${weekday}`) ?? '')
    const closes = String(form.get(`closes_${weekday}`) ?? '')
    const okOpens = TIME.test(opens)
    const okCloses = TIME.test(closes)
    if (!okOpens) fieldErrors[`opens_${weekday}`] = 'invalidValue'
    if (!okCloses) fieldErrors[`closes_${weekday}`] = 'invalidValue'
    if (okOpens && okCloses && closes <= opens) fieldErrors[`closes_${weekday}`] = 'endBeforeStart'
    days.push({ weekday, is_open: true, opens_at: opens, closes_at: closes })
  }
  return Object.keys(fieldErrors).length > 0 ? { ok: false, fieldErrors } : { ok: true, days }
}

export type HolidayInput = { name: string; month: number; day: number }
export type HolidayParse =
  { ok: true; value: HolidayInput } | { ok: false; fieldErrors: Record<string, string> }

/** "Novo feriado": nome (1 a 60), mês e dia válidos (29/02 aceito). */
export function validateHoliday(raw: { name: string; month: string; day: string }): HolidayParse {
  const fieldErrors: Record<string, string> = {}
  const name = raw.name.trim()
  if (name.length < 1 || name.length > 60) fieldErrors.name = 'invalidValue'
  const month = Number(raw.month)
  const day = Number(raw.day)
  if (!Number.isInteger(month) || month < 1 || month > 12) fieldErrors.month = 'invalidValue'
  // 2028 é bissexto: 29/02 vale como feriado próprio (só aparece nos anos bissextos).
  else if (!Number.isInteger(day) || !isValidDay(2028, month, day)) fieldErrors.day = 'invalidDay'
  return Object.keys(fieldErrors).length > 0
    ? { ok: false, fieldErrors }
    : { ok: true, value: { name, month, day } }
}

/** Estado devolvido pelas ações de Horários e feriados. */
export type HoursFormState = {
  ok: boolean
  /** Chave de hours.errors.* (erro geral). */
  error: string | null
  /** Campo -> chave de hours.errors.*. */
  fieldErrors: Record<string, string>
}

export const INITIAL_HOURS_STATE: HoursFormState = { ok: false, error: null, fieldErrors: {} }
