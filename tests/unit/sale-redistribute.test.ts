import { describe, expect, it } from 'vitest'
import { redistributePending, suggestedChangeTotal } from '@/lib/sales/adjust'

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
})

describe('suggestedChangeTotal (valor sugerido na troca)', () => {
  it('o que já foi usado fica no preço antigo; o que falta vai pelo pack do novo profissional', () => {
    // 5 sessões por 500 €, 2 usadas; pack do novo = 300 € → 200 + 3/5 × 300 = 380 €.
    expect(
      suggestedChangeTotal({
        currentTotalCents: 50000,
        quantity: 5,
        remaining: 3,
        newPackTotalCents: 30000,
        receivedCents: 0,
      }),
    ).toBe(38000)
  })

  it('arredonda para o centavo', () => {
    expect(
      suggestedChangeTotal({
        currentTotalCents: 10000,
        quantity: 3,
        remaining: 1,
        newPackTotalCents: 20000,
        receivedCents: 0,
      }),
    ).toBe(6667 + 6667)
  })

  it('nunca abaixo do já recebido', () => {
    expect(
      suggestedChangeTotal({
        currentTotalCents: 50000,
        quantity: 5,
        remaining: 5,
        newPackTotalCents: 20000,
        receivedCents: 50000,
      }),
    ).toBe(50000)
  })

  it('1.33: sem referência de pack (nulo) devolve nulo, não o total atual', () => {
    expect(
      suggestedChangeTotal({
        currentTotalCents: 50000,
        quantity: 5,
        remaining: 3,
        newPackTotalCents: null,
        receivedCents: 0,
      }),
    ).toBeNull()
  })

  it('1.33: 5 sessões, 2 usadas, atual 200 €, pack do novo 240 € → 80 + 144 = 224 €', () => {
    expect(
      suggestedChangeTotal({
        currentTotalCents: 20000,
        quantity: 5,
        remaining: 3,
        newPackTotalCents: 24000,
        receivedCents: 0,
      }),
    ).toBe(22400)
  })

  it('1.33: nenhuma sessão usada → o valor do pack do novo (240 €)', () => {
    expect(
      suggestedChangeTotal({
        currentTotalCents: 20000,
        quantity: 5,
        remaining: 5,
        newPackTotalCents: 24000,
        receivedCents: 0,
      }),
    ).toBe(24000)
  })
})
