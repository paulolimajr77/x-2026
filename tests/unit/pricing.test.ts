import { describe, expect, it } from 'vitest'
import {
  packageQuote,
  splitInstallments,
  suggestPackageTiers,
  suggestPlanTerms,
  tierRanges,
  unitPriceFor,
  type Tier,
} from '@/lib/services/pricing'

const tiers: Tier[] = [
  { minQty: 5, unitCents: 13000 },
  { minQty: 10, unitCents: 11000 },
]
const on = { singlePriceCents: 15000, packageDiscountEnabled: true }
const off = { singlePriceCents: 15000, packageDiscountEnabled: false }

describe('unitPriceFor', () => {
  it.each([
    [1, 15000],
    [4, 15000],
    [5, 13000],
    [9, 13000],
    [10, 11000],
    [20, 11000],
  ])('qtd %i custa %i por atendimento', (qty, expected) => {
    expect(unitPriceFor(on, tiers, qty)).toBe(expected)
  })

  it('sem desconto ou sem faixa vale o avulso', () => {
    expect(unitPriceFor(off, tiers, 10)).toBe(15000)
    expect(unitPriceFor(on, [], 10)).toBe(15000)
  })

  it('não depende da ordem das faixas', () => {
    expect(unitPriceFor(on, [...tiers].reverse(), 10)).toBe(11000)
  })

  it('recusa quantidade que não é inteiro positivo', () => {
    expect(() => unitPriceFor(on, tiers, 0)).toThrow()
    expect(() => unitPriceFor(on, tiers, 2.5)).toThrow()
  })
})

describe('packageQuote', () => {
  it('pacote de 5 a 130 = 650 (economia de 100)', () => {
    expect(packageQuote(on, tiers, 5)).toEqual({
      fullCents: 75000,
      discountCents: 10000,
      totalCents: 65000,
      unitCents: 13000,
    })
  })

  it('com desconto desligado o total é o valor cheio', () => {
    expect(packageQuote(off, tiers, 5)).toEqual({
      fullCents: 75000,
      discountCents: 0,
      totalCents: 75000,
      unitCents: 15000,
    })
  })

  it('pacote de 10 a 110 = 1100', () => {
    expect(packageQuote(on, tiers, 10).totalCents).toBe(110000)
  })
})

describe('tierRanges', () => {
  it('monta as faixas do resumo para conferência', () => {
    expect(tierRanges(on, tiers)).toEqual([
      { from: 1, to: 4, unitCents: 15000 },
      { from: 5, to: 9, unitCents: 13000 },
      { from: 10, to: null, unitCents: 11000 },
    ])
  })

  it('sem desconto há uma faixa só, a do avulso', () => {
    expect(tierRanges(off, tiers)).toEqual([{ from: 1, to: null, unitCents: 15000 }])
    expect(tierRanges(on, [])).toEqual([{ from: 1, to: null, unitCents: 15000 }])
  })
})

describe('splitInstallments', () => {
  it('o centavo que sobra vai na última parcela', () => {
    expect(splitInstallments(65000, 3)).toEqual([21666, 21666, 21668])
    expect(splitInstallments(100, 3)).toEqual([33, 33, 34])
    expect(splitInstallments(65000, 1)).toEqual([65000])
  })

  it('a soma das parcelas é sempre o total', () => {
    for (const [total, n] of [
      [1, 3],
      [99999, 7],
      [65000, 12],
    ] as const) {
      expect(splitInstallments(total, n).reduce((a, b) => a + b, 0)).toBe(total)
    }
  })

  it('recusa n inválido e total que não é inteiro', () => {
    expect(() => splitInstallments(100, 0)).toThrow()
    expect(() => splitInstallments(100, 1.5)).toThrow()
    expect(() => splitInstallments(100.5, 2)).toThrow()
  })
})

describe('sugestões', () => {
  it('pacote: 5 com -10% e 10 com -20%, para baixo à unidade inteira', () => {
    expect(suggestPackageTiers(15000)).toEqual([
      { minQty: 5, unitCents: 13500 },
      { minQty: 10, unitCents: 12000 },
    ])
    // 99,90 -10% = 89,91 -> 89,00
    expect(suggestPackageTiers(9990)[0]).toEqual({ minQty: 5, unitCents: 8900 })
  })

  it('plano: 3, 6 e 12 meses com -5%, -10% e -15%', () => {
    expect(suggestPlanTerms(48000)).toEqual({ 3: 45600, 6: 43200, 12: 40800 })
  })
})
