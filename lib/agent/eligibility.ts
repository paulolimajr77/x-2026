// A IA pode responder esta conversa? Puro e falha fechada: o primeiro motivo da lista vence.
import { TZDate } from '@date-fns/tz'
import { addDaysISO } from '@/lib/agenda/view'
import {
  effectiveHolidays,
  isClinicClosed,
  isoWeekday,
  type BusinessHours,
  type ClinicHolidayRow,
} from '@/lib/clinic/holidays'
import type { CountryCode } from '@/lib/country'
import { todayIn } from '@/lib/dates'

/** O que public.turn_snapshot devolve. */
export type TurnSnapshot = {
  orgStatus: string
  aiModule: boolean
  channelStatus: string
  onlyHuman: boolean
  optedOut: boolean
  internal: boolean
  aiPausedUntil: string | null
  aiPausedIndefinitely: boolean
  handoffAt: string | null
  assignedUserId: string | null
  timezone: string
  country: string
  hours: BusinessHours[]
  holidays: ClinicHolidayRow[]
  skipHolidays: boolean
}

export type Eligibility =
  { eligible: true } | { eligible: false; reason: string; notice?: 'after_hours' }

const OPEN_LOOKAHEAD_DAYS = 21

/** Regras de horário do agente escolhido (`trigger_config` da versão). */
export type HoursRules = { business_hours_only?: boolean; use_holidays?: boolean }

const holidaysAround = (s: TurnSnapshot, today: string) => {
  const year = Number(today.slice(0, 4))
  return [year, year + 1].flatMap((y) => effectiveHolidays(s.country as CountryCode, y, s.holidays))
}

function isOpen(s: TurnSnapshot, now: Date): boolean {
  const today = todayIn(s.timezone, now)
  const local = new TZDate(now.getTime(), s.timezone)
  const time = [local.getHours(), local.getMinutes(), local.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
  const row = s.hours.find((h) => h.weekday === isoWeekday(today))
  if (!row?.is_open || !row.opens_at || !row.closes_at) return false
  if (time < row.opens_at || time >= row.closes_at) return false
  if (!s.skipHolidays) return true

  const holidays = holidaysAround(s, today)
  if (!isClinicClosed(today, s.hours, holidays).closed) return true
  // Feriado em todo dia aberto das próximas semanas = configuração errada: nunca calar para sempre.
  return !Array.from({ length: OPEN_LOOKAHEAD_DAYS }, (_, i) => addDaysISO(today, i + 1)).some(
    (day) => !isClinicClosed(day, s.hours, holidays).closed,
  )
}

/** Próxima abertura da clínica depois de `now`; null = não há dia aberto nas próximas semanas. */
export function nextOpening(s: TurnSnapshot, rules: HoursRules, now: Date): Date | null {
  const today = todayIn(s.timezone, now)
  const holidays = rules.use_holidays ? holidaysAround(s, today) : []
  for (let offset = 0; offset <= OPEN_LOOKAHEAD_DAYS; offset += 1) {
    const day = addDaysISO(today, offset)
    const row = s.hours.find((h) => h.weekday === isoWeekday(day))
    if (!row?.opens_at || isClinicClosed(day, s.hours, holidays).closed) continue
    const [year = 0, month = 1, date = 1] = day.split('-').map(Number)
    const [hour = 0, minute = 0] = row.opens_at.split(':').map(Number)
    const opening = new TZDate(year, month - 1, date, hour, minute, 0, s.timezone)
    if (opening.getTime() > now.getTime()) return new Date(opening.getTime())
  }
  return null
}

/** Sem `rules`, vale o horário da clínica; com elas, só se o agente pedir horário comercial. */
export function checkEligibility(
  s: TurnSnapshot | null,
  now: Date,
  rules?: HoursRules,
): Eligibility {
  const no = (reason: string): Eligibility => ({ eligible: false, reason })
  if (!s || (s.orgStatus !== 'active' && s.orgStatus !== 'trial')) return no('org_inactive')
  if (!s.aiModule) return no('module_off')
  if (s.channelStatus === 'disabled') return no('channel_inactive')
  if (s.onlyHuman) return no('only_human')
  if (s.optedOut) return no('opted_out')
  if (s.internal) return no('internal_contact')
  const paused = s.aiPausedUntil !== null && Date.parse(s.aiPausedUntil) > now.getTime()
  if (s.aiPausedIndefinitely || paused || s.handoffAt || s.assignedUserId) {
    return no('paused_or_human')
  }
  if (rules && !rules.business_hours_only) return { eligible: true }
  const hours = rules ? { ...s, skipHolidays: rules.use_holidays === true } : s
  if (!isOpen(hours, now)) return { eligible: false, reason: 'after_hours', notice: 'after_hours' }
  return { eligible: true }
}
