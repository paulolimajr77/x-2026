// A IA pode responder esta conversa? Puro e falha fechada: o primeiro motivo da lista vence.
import { TZDate } from '@date-fns/tz'
import {
  effectiveHolidays,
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

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

function isOpen(s: TurnSnapshot, now: Date): boolean {
  const today = todayIn(s.timezone, now)
  const local = new TZDate(now.getTime(), s.timezone)
  const time = [local.getHours(), local.getMinutes(), local.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
  const weekOpen = (day: string) => s.hours.find((h) => h.weekday === isoWeekday(day))?.is_open
  const row = s.hours.find((h) => h.weekday === isoWeekday(today))
  if (!row?.is_open || !row.opens_at || !row.closes_at) return false
  if (time < row.opens_at || time >= row.closes_at) return false
  if (!s.skipHolidays) return true

  const year = Number(today.slice(0, 4))
  const holidays = new Set(
    [year, year + 1]
      .flatMap((y) => effectiveHolidays(s.country as CountryCode, y, s.holidays))
      .map((h) => h.date),
  )
  if (!holidays.has(today)) return true
  // Feriado em todo dia aberto das próximas semanas = configuração errada: nunca calar para sempre.
  return !Array.from({ length: OPEN_LOOKAHEAD_DAYS }, (_, i) => addDays(today, i + 1)).some(
    (day) => weekOpen(day) && !holidays.has(day),
  )
}

export function checkEligibility(s: TurnSnapshot | null, now: Date): Eligibility {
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
  if (!isOpen(s, now)) return { eligible: false, reason: 'after_hours', notice: 'after_hours' }
  return { eligible: true }
}
