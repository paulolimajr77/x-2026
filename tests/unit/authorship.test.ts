// Autoria (tarefa 1.46): quem criou o registro e quem é o responsável padrão de uma marcação.
import { describe, expect, it } from 'vitest'
import { authorshipOf, defaultSalesOwner } from '@/lib/authorship'

const ANA = '19e46000-0000-4000-8000-000000000001'
const PAULO = '19e46000-0000-4000-8000-000000000002'
const AT = '2027-03-15T10:30:00.000Z'
const names = new Map([[ANA, { name: 'Ana Gestora' }]])

describe('authorshipOf', () => {
  it('devolve o nome e o instante quando o autor é conhecido', () => {
    expect(authorshipOf(ANA, AT, names)).toEqual({ byName: 'Ana Gestora', at: AT })
  })

  it('devolve null quando não há autor', () => {
    expect(authorshipOf(null, AT, names)).toBeNull()
  })

  it('devolve null quando não há data de criação', () => {
    expect(authorshipOf(ANA, null, names)).toBeNull()
  })

  it('devolve null quando o autor não está no mapa', () => {
    expect(authorshipOf(PAULO, AT, names)).toBeNull()
  })
})

describe('defaultSalesOwner', () => {
  const base = { hasSale: false, saleOwnerId: null, requested: null, currentUserId: ANA }

  it('sem venda e sem pedido: quem está logado', () => {
    expect(defaultSalesOwner(base)).toBe(ANA)
  })

  it('sem venda e com pedido explícito: o pedido', () => {
    expect(defaultSalesOwner({ ...base, requested: PAULO })).toBe(PAULO)
  })

  it('com venda: o responsável da venda, ignorando logado e pedido', () => {
    expect(defaultSalesOwner({ ...base, hasSale: true, saleOwnerId: PAULO, requested: ANA })).toBe(
      PAULO,
    )
  })

  it('com venda sem responsável: continua sem responsável', () => {
    expect(
      defaultSalesOwner({ ...base, hasSale: true, saleOwnerId: null, requested: PAULO }),
    ).toBeNull()
  })

  it('sem venda, sem pedido e sem logado: sem responsável', () => {
    expect(defaultSalesOwner({ ...base, currentUserId: null })).toBeNull()
  })
})
