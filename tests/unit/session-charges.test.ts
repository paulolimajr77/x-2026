import { describe, expect, it } from 'vitest'
import { sessionCharges } from '@/lib/sales/session-charges'

describe('sessionCharges (1.33: venda paga por atendimento)', () => {
  it('500,00 € em 6: 5 × 83,33 € e a última leva a sobra (83,35 €)', () => {
    expect(sessionCharges(50000, 6)).toEqual([8333, 8333, 8333, 8333, 8333, 8335])
  })

  it('divisão exata: 300,00 € em 5 = 5 × 60,00 €', () => {
    expect(sessionCharges(30000, 5)).toEqual([6000, 6000, 6000, 6000, 6000])
  })

  it('a soma é sempre o total, ao centavo', () => {
    for (const [total, qty] of [
      [50000, 6],
      [10000, 3],
      [99999, 7],
      [1, 1],
      [100, 3],
    ] as const) {
      const list = sessionCharges(total, qty)
      expect(list).toHaveLength(qty)
      expect(list.reduce((a, b) => a + b, 0)).toBe(total)
    }
  })

  it('uma sessão leva o total inteiro', () => {
    expect(sessionCharges(12345, 1)).toEqual([12345])
  })
})
