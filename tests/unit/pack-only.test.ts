// Tarefa 1.33: pacote fechado (só pack cadastrado, valor do pack ao centavo).
import { describe, expect, it } from 'vitest'
import { packIssues, packQuote } from '@/lib/services/packs'
import { packTotalsFor, suggestedChangeTotal } from '@/lib/sales/adjust'
import { buildSalePayload, type NewSaleInput } from '@/lib/sales/payload'

const P6 = { id: 'p6', sessions: 6, totalCents: 50000, active: true, sort: 0 }
const SRV = 'e0000000-0000-4000-8000-0000000000e1'
const ctx = {
  service: {
    id: SRV,
    singlePriceCents: 9000, // avulso existe, mas não entra na conta do pack
    packageDiscountEnabled: true,
    sellsPackage: true,
    sellsPlan: false,
    planSessionsPerWeek: null,
  },
  tiers: [{ minQty: 2, unitCents: 1000 }], // faixas antigas: ignoradas
  terms: [],
  packs: [P6],
  tz: 'Europe/Lisbon',
  today: '2026-12-08',
}
const sale = (extra: Partial<NewSaleInput> = {}): NewSaleInput => ({
  clientRequestId: 'c0000000-0000-4000-8000-0000000000c1',
  patientId: 'a0000000-0000-4000-8000-0000000000a1',
  serviceId: SRV,
  kind: 'package',
  quantity: 6,
  packId: 'p6',
  paymentMode: 'per_session',
  ...extra,
})

describe('packQuote', () => {
  it('cheio = total do pack, desconto 0, unidade para baixo', () => {
    expect(packQuote({ singlePriceCents: 9000 }, P6)).toEqual({
      fullCents: 50000,
      discountCents: 0,
      totalCents: 50000,
      unitCents: 8333,
    })
  })

  it('sem avulso (0) o resultado é o mesmo', () => {
    expect(packQuote({ singlePriceCents: 0 }, P6).fullCents).toBe(50000)
  })
})

describe('packIssues', () => {
  it('pack caro demais para o avulso é aceito (sem teto)', () => {
    expect(packIssues(100, [P6])).toEqual([])
  })

  it('sem nenhum pack ativo: package_needs_pack', () => {
    expect(packIssues(0, []).map((i) => i.code)).toContain('package_needs_pack')
    expect(packIssues(0, [{ ...P6, active: false }]).map((i) => i.code)).toContain(
      'package_needs_pack',
    )
  })

  it('com um pack ativo válido: nada a acusar', () => {
    expect(packIssues(0, [P6])).toEqual([])
  })

  it('o código antigo do teto nunca mais aparece', () => {
    const codes = packIssues(1, [{ ...P6, totalCents: 999999 }]).map((i) => i.code as string)
    expect(codes).not.toContain('pack_above_full_price')
  })
})

describe('buildSalePayload: pacote fechado', () => {
  it('pack escolhido: cheio = total = valor do pack, desconto 0, 6 × 83,33 + sobra no banco', () => {
    const { sale: s } = buildSalePayload(sale(), ctx)
    expect(s).toMatchObject({
      quantity: 6,
      fullPriceCents: 50000,
      discountCents: 0,
      totalCents: 50000,
      servicePackId: 'p6',
    })
  })

  it('pacote sem packId: pack_required (nem as faixas nem o avulso valem)', () => {
    expect(() => buildSalePayload(sale({ packId: null }), ctx)).toThrow('pack_required')
    expect(() => buildSalePayload(sale({ packId: undefined, quantity: 3 }), ctx)).toThrow(
      'pack_required',
    )
  })

  it('desconto maior que zero em pacote: discount_not_allowed', () => {
    expect(() => buildSalePayload(sale({ discountCents: 1 }), ctx)).toThrow('discount_not_allowed')
    expect(() => buildSalePayload(sale({ discountCents: 5000 }), ctx)).toThrow(
      'discount_not_allowed',
    )
  })

  it('pack de outro serviço/desligado ou quantidade diferente: pack_mismatch', () => {
    expect(() => buildSalePayload(sale({ packId: 'zz' }), ctx)).toThrow('pack_mismatch')
    expect(() => buildSalePayload(sale({ quantity: 5 }), ctx)).toThrow('pack_mismatch')
  })

  it('parcelado: a última parcela leva a sobra e a soma é o total do pack', () => {
    const { installments } = buildSalePayload(
      sale({ paymentMode: 'installments', installmentCount: 3 }),
      ctx,
    )
    expect(installments.reduce((a, i) => a + i.amountCents, 0)).toBe(50000)
  })
})

describe('suggestedChangeTotal (1.33)', () => {
  const base = {
    currentTotalCents: 20000,
    quantity: 5,
    remaining: 3,
    newPackTotalCents: 24000,
    receivedCents: 0,
  }

  it('2 usadas pelo valor antigo, 3 restantes pelo pack do novo: 80 + 144 = 224 €', () => {
    expect(suggestedChangeTotal(base)).toBe(22400)
  })

  it('nenhuma sessão usada: o valor do pack do novo', () => {
    expect(suggestedChangeTotal({ ...base, remaining: 5 })).toBe(24000)
  })

  it('sem referência (nulo): devolve nulo, não o total atual', () => {
    expect(suggestedChangeTotal({ ...base, newPackTotalCents: null })).toBeNull()
  })

  it('nunca abaixo do já recebido', () => {
    expect(suggestedChangeTotal({ ...base, receivedCents: 30000 })).toBe(30000)
  })
})

describe('packTotalsFor (valor do pack por profissional na troca)', () => {
  it('quem tem preço próprio usa o dele; quem não tem usa o valor do pack do serviço', () => {
    expect(
      packTotalsFor({
        servicePackTotalCents: 24000,
        professionalIds: ['ana', 'rui'],
        ownPrices: [{ userId: 'rui', totalCents: 30000 }],
      }),
    ).toEqual({ ana: 24000, rui: 30000 })
  })

  it('venda sem pack: só quem tem preço próprio', () => {
    expect(
      packTotalsFor({
        servicePackTotalCents: null,
        professionalIds: ['ana', 'rui'],
        ownPrices: [{ userId: 'rui', totalCents: 30000 }],
      }),
    ).toEqual({ rui: 30000 })
  })

  it('venda sem pack e ninguém com preço próprio: vazio', () => {
    expect(
      packTotalsFor({ servicePackTotalCents: null, professionalIds: ['ana'], ownPrices: [] }),
    ).toEqual({})
  })

  it('preço próprio de quem não está na lista de candidatos não entra', () => {
    expect(
      packTotalsFor({
        servicePackTotalCents: 24000,
        professionalIds: ['ana'],
        ownPrices: [{ userId: 'zed', totalCents: 1 }],
      }),
    ).toEqual({ ana: 24000 })
  })
})
