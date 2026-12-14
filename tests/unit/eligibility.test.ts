// O agente só responde quando tudo deixa: cada motivo e a ordem entre eles (o primeiro vence).
import { describe, expect, it } from 'vitest'
import { checkEligibility, type TurnSnapshot } from '@/lib/agent/eligibility'

// Segunda-feira, 10:00 em Lisboa (UTC no inverno).
const NOW = new Date('2026-12-14T10:00:00Z')
const at = (time: string) => new Date(`2026-12-14T${time}Z`)

const WEEK = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  is_open: weekday <= 5,
  opens_at: weekday <= 5 ? '08:00:00' : null,
  closes_at: weekday <= 5 ? '18:00:00' : null,
}))

const OK: TurnSnapshot = {
  orgStatus: 'active',
  aiModule: true,
  channelStatus: 'connected',
  onlyHuman: false,
  optedOut: false,
  internal: false,
  aiPausedUntil: null,
  aiPausedIndefinitely: false,
  handoffAt: null,
  assignedUserId: null,
  timezone: 'Europe/Lisbon',
  country: 'PT',
  hours: WEEK,
  holidays: [],
  skipHolidays: false,
}

const check = (over: Partial<TurnSnapshot> = {}, now = NOW) =>
  checkEligibility({ ...OK, ...over }, now)
const no = (reason: string) => ({ eligible: false, reason })
const AFTER_HOURS = { eligible: false, reason: 'after_hours', notice: 'after_hours' }

const custom = (month: number, day: number) => ({
  kind: 'custom' as const,
  holiday_key: null,
  name: 'Fechado',
  month,
  day,
})

describe('checkEligibility', () => {
  it('tudo certo: elegível', () => {
    expect(check()).toEqual({ eligible: true })
    expect(check({ orgStatus: 'trial' })).toEqual({ eligible: true })
    expect(check({ channelStatus: 'disconnected' })).toEqual({ eligible: true })
    expect(check({ aiPausedUntil: '2026-12-14T09:59:00Z' })).toEqual({ eligible: true })
  })

  it('sem snapshot: falha fechada', () => {
    expect(checkEligibility(null, NOW)).toEqual(no('org_inactive'))
  })

  it.each<[Partial<TurnSnapshot>, string]>([
    [{ orgStatus: 'suspended' }, 'org_inactive'],
    [{ orgStatus: 'closed' }, 'org_inactive'],
    [{ aiModule: false }, 'module_off'],
    [{ channelStatus: 'disabled' }, 'channel_inactive'],
    [{ onlyHuman: true }, 'only_human'],
    [{ optedOut: true }, 'opted_out'],
    [{ internal: true }, 'internal_contact'],
    [{ aiPausedIndefinitely: true }, 'paused_or_human'],
    [{ aiPausedUntil: '2026-12-14T10:01:00Z' }, 'paused_or_human'],
    [{ handoffAt: '2026-12-01T00:00:00Z' }, 'paused_or_human'],
    [{ assignedUserId: 'u-1' }, 'paused_or_human'],
  ])('%j -> %s', (over, reason) => {
    expect(check(over)).toEqual(no(reason))
  })

  it('o primeiro motivo da lista vence', () => {
    let over: Partial<TurnSnapshot> = {
      orgStatus: 'closed',
      aiModule: false,
      channelStatus: 'disabled',
      onlyHuman: true,
      optedOut: true,
      internal: true,
      assignedUserId: 'u-1',
      hours: [],
    }
    const fixes: [string, Partial<TurnSnapshot>][] = [
      ['org_inactive', { orgStatus: 'active' }],
      ['module_off', { aiModule: true }],
      ['channel_inactive', { channelStatus: 'connected' }],
      ['only_human', { onlyHuman: false }],
      ['opted_out', { optedOut: false }],
      ['internal_contact', { internal: false }],
      ['paused_or_human', { assignedUserId: null }],
    ]
    for (const [reason, fix] of fixes) {
      expect(check(over)).toEqual(no(reason))
      over = { ...over, ...fix }
    }
    expect(check(over)).toEqual(AFTER_HOURS)
  })

  it('a grade vale no fuso da clínica: abre inclusive, fecha exclusive', () => {
    expect(check({}, at('07:59:00'))).toEqual(AFTER_HOURS)
    expect(check({}, at('08:00:00'))).toEqual({ eligible: true })
    expect(check({}, at('17:59:00'))).toEqual({ eligible: true })
    expect(check({}, at('18:00:00'))).toEqual(AFTER_HOURS)
    // 10:00Z = 07:00 em São Paulo
    expect(check({ timezone: 'America/Sao_Paulo' })).toEqual(AFTER_HOURS)
  })

  it('dia fechado na semana (sábado)', () => {
    expect(check({}, new Date('2026-12-19T10:00:00Z'))).toEqual(AFTER_HOURS)
  })

  it('feriado só conta com skipHolidays', () => {
    const holidays = [custom(12, 14)]
    expect(check({ holidays })).toEqual({ eligible: true })
    expect(check({ holidays, skipHolidays: true })).toEqual(AFTER_HOURS)
  })

  it('se todo dia aberto dos próximos 21 é feriado, vale a grade (nunca cala para sempre)', () => {
    const holidays = Array.from({ length: 35 }, (_, i) => {
      const day = new Date(Date.UTC(2026, 11, 14 + i))
      return custom(day.getUTCMonth() + 1, day.getUTCDate())
    })
    expect(check({ holidays, skipHolidays: true })).toEqual({ eligible: true })
    expect(check({ holidays, skipHolidays: true }, at('20:00:00'))).toEqual(AFTER_HOURS)
  })
})
