import { describe, expect, it } from 'vitest'
import {
  PROTECTION_DEFAULTS,
  PROTECTION_PROFILES,
  effectiveProtection,
  isLoosening,
  paceDelay,
  protectionSchema,
  warmupCap,
} from '@/lib/channels/pacing'

describe('paceDelay', () => {
  it('vaga liberada: envia', () => {
    expect(paceDelay({ allowed: true, waitSeconds: 0, reason: 'ok' })).toEqual({ send: true })
  })

  it.each([1, 60])('espera de %i s: aguarda no próprio envio', (waitSeconds) => {
    expect(paceDelay({ allowed: false, waitSeconds, reason: 'gap' })).toEqual({
      waitMs: waitSeconds * 1000,
    })
  })

  it.each([
    [61, 'hour_cap'],
    [43_200, 'day_cap'],
  ])('espera de %i s (%s): tentar mais tarde', (waitSeconds, reason) => {
    expect(paceDelay({ allowed: false, waitSeconds, reason })).toEqual({
      retryInSeconds: waitSeconds,
    })
  })
})

const DEFAULTS = {
  replyFrom: 7,
  replyTo: 22,
  initiateFrom: 9,
  initiateTo: 19,
  initiateDays: [1, 2, 3, 4, 5],
  sundays: false,
  warmedUp: false,
  numberStartedOn: null,
  dailyCap: 50,
  maxPerHour: 120,
  minGapSeconds: 1.2,
  jitterSeconds: 0.8,
  repeatWindow: 20,
  repeatSimilarity: 0.8,
  repeatCopies: 2,
  delayReadMs: 900,
  delayPerCharMs: 22,
  delayMinMs: 1200,
  delayMaxMs: 7500,
  timezone: null,
}

describe('proteção de envio: padrão e valores efetivos', () => {
  it('os padrões são os do contrato', () => {
    expect(PROTECTION_DEFAULTS).toEqual(DEFAULTS)
  })

  it('o gravado vale por cima do padrão; sem nada gravado vale o padrão', () => {
    expect(effectiveProtection({})).toEqual(DEFAULTS)
    expect(effectiveProtection({ dailyCap: 10, sundays: true })).toEqual({
      ...DEFAULTS,
      dailyCap: 10,
      sundays: true,
    })
  })
})

describe('protectionSchema', () => {
  const ok = (value: unknown) => protectionSchema.safeParse(value).success

  it('é parcial: vazio passa e não inventa chaves', () => {
    expect(protectionSchema.parse({})).toEqual({})
    expect(protectionSchema.parse({ dailyCap: 10 })).toEqual({ dailyCap: 10 })
  })

  it.each([
    { replyFrom: 0, replyTo: 24 },
    { initiateDays: [] },
    { initiateDays: [1, 6] },
    { numberStartedOn: '2024-02-29' },
    { timezone: 'America/Sao_Paulo' },
    { warmedUp: true, sundays: true },
    { dailyCap: 1, maxPerHour: 1000, minGapSeconds: 0.5, jitterSeconds: 0 },
    { repeatWindow: 5, repeatSimilarity: 1, repeatCopies: 10 },
    { delayReadMs: 0, delayPerCharMs: 200, delayMinMs: 0, delayMaxMs: 1200 },
    { delayMinMs: 7500 },
  ])('aceita %j', (value) => {
    expect(ok(value)).toBe(true)
  })

  it.each([
    { desconhecida: 1 },
    { replyFrom: 22 },
    { replyTo: 7 },
    { initiateFrom: 19 },
    { initiateTo: 9 },
    { replyFrom: -1 },
    { replyTo: 25 },
    { replyFrom: 7.5 },
    { initiateDays: [0] },
    { initiateDays: [7] },
    { initiateDays: [1, 1] },
    { numberStartedOn: '2026-02-30' },
    { numberStartedOn: '01/02/2026' },
    { sundays: 'sim' },
    { dailyCap: 0 },
    { dailyCap: 1001 },
    { dailyCap: 1.5 },
    { maxPerHour: 1001 },
    { minGapSeconds: 0.4 },
    { minGapSeconds: 61 },
    { jitterSeconds: 31 },
    { repeatWindow: 4 },
    { repeatWindow: 101 },
    { repeatSimilarity: 0.4 },
    { repeatSimilarity: 1.1 },
    { repeatCopies: 11 },
    { delayReadMs: 10001 },
    { delayPerCharMs: 201 },
    { delayMinMs: 15001 },
    { delayMaxMs: 1199 },
    { delayMaxMs: 30001 },
    { delayMinMs: 7501 },
    { delayMinMs: 3000, delayMaxMs: 2000 },
    { timezone: 'Lua/Cratera' },
  ])('recusa %j', (value) => {
    expect(ok(value)).toBe(false)
  })
})

describe('isLoosening', () => {
  it.each([
    { dailyCap: 51 },
    { maxPerHour: 121 },
    { minGapSeconds: 1.1 },
    { repeatCopies: 3 },
    { repeatSimilarity: 0.81 },
    { repeatWindow: 19 },
    { warmedUp: true },
    { healthWindowMs: 60_000 },
    { blockRateThreshold: 1 },
    { healthCooldownMs: 0 },
  ])('%j afrouxa', (value) => {
    expect(isLoosening(value)).toBe(true)
  })

  it.each([
    {},
    { dailyCap: 50, maxPerHour: 120, minGapSeconds: 1.2, repeatCopies: 2 },
    { repeatSimilarity: 0.8, repeatWindow: 20, warmedUp: false },
    { dailyCap: 10, minGapSeconds: 5, repeatCopies: 1, repeatWindow: 50 },
  ])('%j não afrouxa', (value) => {
    expect(isLoosening(value)).toBe(false)
  })
})

describe('warmupCap (aquecimento do número)', () => {
  const today = '2026-03-31'
  const cap = (numberStartedOn: string | null, dailyCap = 1000, warmedUp = false) =>
    warmupCap({ numberStartedOn, warmedUp, dailyCap }, today)

  it.each([
    [null, 20],
    ['2026-03-31', 20],
    ['2026-03-28', 20],
    ['2026-03-27', 50],
    ['2026-03-24', 50],
    ['2026-03-23', 100],
    ['2026-03-17', 100],
    ['2026-03-16', 200],
    ['2026-03-01', 200],
    ['2026-02-28', 1000],
  ])('início %s: teto %i', (started, expected) => {
    expect(cap(started)).toBe(expected)
  })

  it('nunca passa do teto diário configurado', () => {
    expect(cap('2026-03-01', 30)).toBe(30)
    expect(cap(null, 5)).toBe(5)
  })

  it('número já aquecido usa o teto diário', () => {
    expect(cap(null, 300, true)).toBe(300)
  })
})

describe('perfis', () => {
  const FIELDS = [
    'dailyCap',
    'maxPerHour',
    'minGapSeconds',
    'jitterSeconds',
    'repeatWindow',
    'repeatSimilarity',
    'repeatCopies',
    'delayReadMs',
    'delayPerCharMs',
    'delayMinMs',
    'delayMaxMs',
    'warmedUp',
  ]
  const profile = (...values: (number | boolean)[]) =>
    Object.fromEntries(FIELDS.map((field, i) => [field, values[i]]))

  it('cada perfil preenche só os campos de ritmo, com os valores do contrato', () => {
    expect(PROTECTION_PROFILES).toEqual({
      careful: profile(20, 60, 3, 2, 30, 0.75, 1, 1500, 35, 2000, 12000, false),
      normal: profile(50, 120, 1.2, 0.8, 20, 0.8, 2, 900, 22, 1200, 7500, false),
      fast: profile(150, 240, 0.8, 0.5, 20, 0.85, 3, 600, 15, 800, 5000, true),
    })
  })

  it('todos passam no schema e só o Rápido afrouxa', () => {
    for (const values of Object.values(PROTECTION_PROFILES)) {
      expect(protectionSchema.safeParse(values).success).toBe(true)
    }
    expect(isLoosening(PROTECTION_PROFILES.careful)).toBe(false)
    expect(isLoosening(PROTECTION_PROFILES.normal)).toBe(false)
    expect(isLoosening(PROTECTION_PROFILES.fast)).toBe(true)
  })
})
