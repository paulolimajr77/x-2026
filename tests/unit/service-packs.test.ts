import { describe, expect, it } from 'vitest'
import { activePacks, MAX_ACTIVE_PACKS, packIssues, packQuote } from '@/lib/services/packs'
import { buildSalePayload, salePayloadToRpc, type NewSaleInput } from '@/lib/sales/payload'

const P5 = { id: 'p5', sessions: 5, totalCents: 30000, active: true, sort: 0 }
const P10 = { id: 'p10', sessions: 10, totalCents: 55000, active: true, sort: 1 }
const OFF = { id: 'p8', sessions: 8, totalCents: 50000, active: false, sort: 2 }

describe('packQuote', () => {
  it('1.33: valor cheio = total do pack, desconto 0 (o avulso não entra)', () => {
    expect(packQuote({ singlePriceCents: 7000 }, P5)).toEqual({
      fullCents: 30000,
      discountCents: 0,
      totalCents: 30000,
      unitCents: 6000,
    })
  })
})

describe('activePacks', () => {
  it('só os ligados, na ordem escolhida', () => {
    expect(activePacks([P10, OFF, P5]).map((p) => p.id)).toEqual(['p5', 'p10'])
  })
})

describe('packIssues', () => {
  it('1.33: sem o teto "avulso x sessões": pack acima disso é aceito', () => {
    expect(packIssues(7000, [{ ...P5, totalCents: 36000 }])).toEqual([])
    expect(packIssues(0, [{ ...P5, totalCents: 36000 }])).toEqual([])
  })

  it('1.33: serviço de pacote sem pack ativo: package_needs_pack', () => {
    expect(packIssues(7000, []).map((i) => i.code)).toContain('package_needs_pack')
    expect(packIssues(7000, [OFF]).map((i) => i.code)).toContain('package_needs_pack')
    expect(packIssues(7000, [P5]).map((i) => i.code)).not.toContain('package_needs_pack')
  })

  it('sessões repetidas e fora de 2..999 são recusadas', () => {
    expect(
      packIssues(7000, [P5, { ...P10, sessions: 5 }, { ...P10, id: 'x', sessions: 1 }]),
    ).toEqual([
      { index: 1, code: 'pack_duplicate_sessions' },
      { index: 2, code: 'pack_invalid_sessions' },
    ])
  })

  it('total precisa ser positivo', () => {
    expect(packIssues(7000, [{ ...P5, totalCents: 0 }])).toContainEqual({
      index: 0,
      code: 'pack_invalid_total',
    })
  })

  it(`mais de ${MAX_ACTIVE_PACKS} ativos é recusado`, () => {
    const many = Array.from({ length: 11 }, (_, i) => ({
      id: String(i),
      sessions: i + 2,
      totalCents: 1000,
      active: true,
      sort: i,
    }))
    expect(packIssues(7000, many)).toEqual([{ index: 10, code: 'too_many_packs' }])
  })

  it('a lista inteira (ligados e desligados) não passa de 10 itens, como no banco', () => {
    const list = Array.from({ length: 11 }, (_, i) => ({
      id: String(i),
      sessions: i + 2,
      totalCents: 1000,
      active: i !== 0,
      sort: i,
    }))
    expect(packIssues(7000, list)).toEqual([{ index: 10, code: 'too_many_packs' }])
  })

  it('pack desligado não conta no teto nem como pack ativo; o valor dele não é conferido', () => {
    const codes = packIssues(7000, [P5, { ...OFF, totalCents: 999999 }]).map((i) => i.code)
    expect(codes).toEqual([])
  })
})

const SRV = 'e0000000-0000-4000-8000-0000000000e1'
const ctx = {
  service: {
    id: SRV,
    singlePriceCents: 7000,
    packageDiscountEnabled: true,
    sellsPackage: true,
    sellsPlan: false,
    planSessionsPerWeek: null,
  },
  tiers: [{ minQty: 6, unitCents: 6500 }],
  terms: [],
  packs: [P5, P10, OFF],
  tz: 'Europe/Lisbon',
  today: '2026-12-01',
}
const sale = (extra: Partial<NewSaleInput> = {}): NewSaleInput => ({
  clientRequestId: 'c0000000-0000-4000-8000-0000000000c1',
  patientId: 'a0000000-0000-4000-8000-0000000000a1',
  serviceId: SRV,
  kind: 'package',
  quantity: 5,
  paymentMode: 'upfront',
  ...extra,
})

describe('buildSalePayload com pack', () => {
  it('pack escolhido: cheio = total = valor do pack, sem desconto, e o pack vai para o banco', () => {
    const p = buildSalePayload(sale({ packId: 'p5' }), ctx)
    expect(p.sale).toMatchObject({
      quantity: 5,
      fullPriceCents: 30000,
      discountCents: 0,
      totalCents: 30000,
      unitPriceCents: 6000,
      servicePackId: 'p5',
    })
    expect(salePayloadToRpc(p).sale.service_pack_id).toBe('p5')
  })

  it('quantidade diferente das sessões do pack é recusada', () => {
    expect(() => buildSalePayload(sale({ packId: 'p5', quantity: 6 }), ctx)).toThrow(
      'pack_mismatch',
    )
  })

  it('pack desligado ou desconhecido é recusado', () => {
    expect(() => buildSalePayload(sale({ packId: 'p8', quantity: 8 }), ctx)).toThrow(
      'pack_mismatch',
    )
    expect(() => buildSalePayload(sale({ packId: 'zz' }), ctx)).toThrow('pack_mismatch')
  })

  it('1.33: sem pack (outra quantidade) não existe mais: pack_required, faixas ignoradas', () => {
    expect(() => buildSalePayload(sale({ quantity: 6 }), ctx)).toThrow('pack_required')
  })
})
