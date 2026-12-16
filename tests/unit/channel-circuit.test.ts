// Disjuntor do número (porte de health/circuit.ts do Deskcomm).
import { describe, expect, it, vi } from 'vitest'
import {
  degradation,
  healthKnobs,
  healthTick,
  HEALTH_DEFAULTS,
  type SessionRates,
} from '@/lib/channels/circuit'

const rates = (extra: Partial<SessionRates> = {}): SessionRates => ({
  total_sends: 20,
  blocked_sends: 0,
  sent_leads: 20,
  responded_leads: 20,
  ...extra,
})

describe('degradation', () => {
  const floor = { ...HEALTH_DEFAULTS, responseRateFloor: 0.2 }
  it.each([
    ['10% de bloqueio com amostra', rates({ blocked_sends: 2 }), HEALTH_DEFAULTS, 'block_rate'],
    ['abaixo do limiar', rates({ blocked_sends: 1 }), HEALTH_DEFAULTS, null],
    ['amostra pequena', rates({ total_sends: 9, blocked_sends: 9 }), HEALTH_DEFAULTS, null],
    ['pouca resposta não segura por padrão', rates({ responded_leads: 0 }), HEALTH_DEFAULTS, null],
    ['pouca resposta com piso', rates({ responded_leads: 3 }), floor, 'response_rate'],
    ['piso sem amostra', rates({ sent_leads: 19, responded_leads: 0 }), floor, null],
  ])('%s', (_, r, knobs, expected) => {
    expect(degradation(r, knobs)).toBe(expected)
  })

  it('limiar do canal vence o padrão; o que não é número não', () => {
    expect(healthKnobs({ blockRateMinSends: 3, healthCooldownMs: 'x', dailyCap: 1 })).toEqual({
      ...HEALTH_DEFAULTS,
      blockRateMinSends: 3,
    })
    expect(healthKnobs(null)).toEqual(HEALTH_DEFAULTS)
  })
})

describe('healthTick', () => {
  const now = Date.parse('2026-12-12T12:00:00.000Z')
  const bad = rates({ blocked_sends: 20 })
  const at = (ms: number) => new Date(now + ms).toISOString()
  async function run(reason: string | null, until: string | null, measured: SessionRates) {
    const setHealth = vi.fn(async () => {})
    await healthTick(
      { rates: async () => measured, setHealth },
      [{ channel_id: 'c', protection: {}, health_hold_reason: reason, health_hold_until: until }],
      { log: () => {}, now },
    )
    return setHealth.mock.calls
  }

  it.each([
    ['são e solto: nada', null, null, rates(), []],
    ['degradou: segura', null, null, bad, [['c', 'block_rate', 3_600_000]]],
    ['segurado, na espera, já são: continua', 'block_rate', at(1), rates(), []],
    ['espera vencida, ainda ruim: continua', 'block_rate', at(-1), bad, []],
    ['espera vencida e são: solta', 'block_rate', at(-1), rates(), [['c', null, 3_600_000]]],
  ])('%s', async (_, reason, until, measured, expected) => {
    expect(await run(reason, until, measured)).toEqual(expected)
  })
})
