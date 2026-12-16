import { describe, expect, it } from 'vitest'
import { esperaDoPedido } from '@/lib/channels/reenvio-desacelerado'

describe('esperaDoPedido', () => {
  it.each([
    [undefined, 60_000],
    [-5, 60_000],
    ['90000', 60_000],
    [1_000, 30_000],
    [90_000, 90_000],
    [3_600_000, 300_000],
  ])('%o -> %i ms', (asked, expected) => {
    expect(esperaDoPedido(asked)).toBe(expected)
  })
})
