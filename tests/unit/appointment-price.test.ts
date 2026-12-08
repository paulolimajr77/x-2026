// 1.32-I: o preço do atendimento avulso vem da tabela, que desde a 1.33 parte 2 é só o preço do
// serviço (nenhum preço por profissional); mudar exige agenda.price_override e uma justificativa.
import { describe, expect, it } from 'vitest'
import { priceDecision, tablePrice } from '@/lib/agenda/price'

describe('tablePrice', () => {
  it('é o preço do serviço, mesmo que ainda chegue um preço de profissional', () => {
    // Em variável (não literal) para o teste valer sem o campo antigo no tipo.
    const stale = { servicePriceCents: 5000, professionalPriceCents: 12000 }
    expect(tablePrice(stale)).toBe(5000)
  })
  it('serviço sem preço avulso: nulo, o preço antigo do profissional não serve', () => {
    const stale = { servicePriceCents: null, professionalPriceCents: 12000 }
    expect(tablePrice(stale)).toBeNull()
  })
})

describe('priceDecision', () => {
  const base = { table: 5000, canOverride: false, note: null as string | null }

  it('sem preço enviado: o de tabela, sem justificativa', () => {
    expect(priceDecision({ ...base, sent: null })).toEqual({
      ok: true,
      priceCents: 5000,
      note: null,
    })
  })
  it('preço igual ao de tabela: grava sem justificativa', () => {
    expect(priceDecision({ ...base, sent: 5000, note: 'qualquer' })).toEqual({
      ok: true,
      priceCents: 5000,
      note: null,
    })
  })
  it('preço diferente sem a permissão: recusa', () => {
    expect(priceDecision({ ...base, sent: 4000, note: 'Desconto' })).toEqual({
      ok: false,
      error: 'priceNotAllowed',
    })
  })
  it('com a permissão e sem justificativa: recusa', () => {
    expect(priceDecision({ ...base, canOverride: true, sent: 4000, note: '  ' })).toEqual({
      ok: false,
      error: 'priceNoteRequired',
    })
  })
  it('com a permissão e a justificativa: grava o preço e o motivo aparado', () => {
    expect(priceDecision({ ...base, canOverride: true, sent: 4000, note: ' Da casa ' })).toEqual({
      ok: true,
      priceCents: 4000,
      note: 'Da casa',
    })
  })
  it('sem preço enviado e sem preço de tabela: pede o preço', () => {
    expect(priceDecision({ ...base, table: null, sent: null })).toEqual({
      ok: false,
      error: 'invalidPrice',
    })
  })
})
