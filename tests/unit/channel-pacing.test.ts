import { describe, expect, it } from 'vitest'
import { paceDelay } from '@/lib/channels/pacing'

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
