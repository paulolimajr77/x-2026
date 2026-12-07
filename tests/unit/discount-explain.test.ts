import { describe, expect, it } from 'vitest'
import { explainDiscount, formatPercentBp } from '@/lib/services/discount'

describe('explainDiscount', () => {
  it('350 → 300 em 5 sessões: desconto 50, 14,29% e 60 por sessão', () => {
    expect(explainDiscount(35000, 30000, 5)).toEqual({
      discountCents: 5000,
      percentBp: 1429,
      perSessionCents: 6000,
    })
  })

  it('sem desconto: tudo zero menos o valor por sessão', () => {
    expect(explainDiscount(35000, 35000, 5)).toEqual({
      discountCents: 0,
      percentBp: 0,
      perSessionCents: 7000,
    })
  })

  it('valor por sessão arredonda para baixo (a sobra fica no total)', () => {
    expect(explainDiscount(30000, 10000, 3).perSessionCents).toBe(3333)
  })

  it('valor cheio zero não divide por zero', () => {
    expect(explainDiscount(0, 0, 1)).toEqual({ discountCents: 0, percentBp: 0, perSessionCents: 0 })
  })

  it('recusa quantidade que não é inteiro positivo', () => {
    expect(() => explainDiscount(100, 100, 0)).toThrow(RangeError)
  })
})

describe('formatPercentBp', () => {
  it('na tela o percentual vai inteiro, arredondado', () => {
    expect(formatPercentBp(1429)).toBe(14)
    expect(formatPercentBp(1450)).toBe(15)
    expect(formatPercentBp(0)).toBe(0)
  })
})
