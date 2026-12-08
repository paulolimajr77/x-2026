import { describe, expect, it } from 'vitest'
import * as adjust from '@/lib/sales/adjust'
import { redistributePending } from '@/lib/sales/adjust'

describe('redistributePending (igual ao app.redistribute_sale_pending)', () => {
  it('3 pendentes de 100 €, total +60 € → 120 € cada', () => {
    expect(redistributePending([10000, 10000, 10000], 0, 36000)).toEqual({
      pending: [12000, 12000, 12000],
      newEntryCents: null,
    })
  })

  it('o último leva o resto do arredondamento', () => {
    expect(redistributePending([12000, 12000, 12000], 0, 36001).pending).toEqual([
      12000, 12000, 12001,
    ])
    expect(redistributePending([12000, 12000, 12000], 0, 35999).pending).toEqual([
      12000, 12000, 11999,
    ])
  })

  it('o pago fica; o pendente leva a diferença', () => {
    expect(redistributePending([25000], 25000, 40000)).toEqual({
      pending: [15000],
      newEntryCents: null,
    })
  })

  it('sem pendente: a diferença vira um lançamento novo', () => {
    expect(redistributePending([], 30000, 50000)).toEqual({ pending: [], newEntryCents: 20000 })
  })

  it('total igual ao recebido: os pendentes somem', () => {
    expect(redistributePending([10000, 10000], 5000, 5000)).toEqual({
      pending: [],
      newEntryCents: null,
    })
  })

  it('abaixo do recebido: erro', () => {
    expect(() => redistributePending([25000], 25000, 20000)).toThrow('total_below_received')
  })

  it('pendente que ficaria zerado ou negativo: erro', () => {
    expect(() => redistributePending([1000, 9000], 0, 1500)).toThrow('pending_too_small')
  })

  it('1.33 parte 2: sem troca de profissional, não há valor sugerido nem valores por pessoa', () => {
    expect(Object.keys(adjust)).toEqual(['redistributePending'])
  })
})
