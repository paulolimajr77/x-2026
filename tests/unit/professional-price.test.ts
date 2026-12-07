import { describe, expect, it } from 'vitest'
import {
  isPricedPerProfessional,
  professionalPrice,
  professionalsForService,
  type ServiceProfessionalRows,
} from '@/lib/services/professional-price'

const service = { singlePriceCents: 6000 }
const packs = [
  { id: 'p5', sessions: 5, totalCents: 25000, active: true, sort: 0 },
  { id: 'p10', sessions: 10, totalCents: 45000, active: true, sort: 1 },
]
const rows: ServiceProfessionalRows = {
  professionals: [
    { userId: 'ana', singlePriceCents: null },
    { userId: 'rui', singlePriceCents: 12000 },
  ],
  packPrices: [
    { packId: 'p5', userId: 'ana', totalCents: 30000 },
    { packId: 'p5', userId: 'rui', totalCents: 50000 },
  ],
}

describe('professionalPrice', () => {
  it('sem linha do profissional: preço do serviço e dos packs', () => {
    const empty = { professionals: [], packPrices: [] }
    expect(professionalPrice(service, packs, empty, 'ana')).toEqual({
      singlePriceCents: 6000,
      packs,
    })
  })

  it('com avulso próprio: o do profissional', () => {
    expect(professionalPrice(service, packs, rows, 'rui').singlePriceCents).toBe(12000)
    expect(professionalPrice(service, packs, rows, 'ana').singlePriceCents).toBe(6000)
  })

  it('com pack próprio: o valor do profissional; sem, o do pack', () => {
    const rui = professionalPrice(service, packs, rows, 'rui').packs
    expect(rui.map((p) => [p.id, p.totalCents])).toEqual([
      ['p5', 50000],
      ['p10', 45000],
    ])
    const ana = professionalPrice(service, packs, rows, 'ana').packs
    expect(ana[0].totalCents).toBe(30000)
  })
})

describe('quem faz o serviço', () => {
  it('lista vazia: todos fazem', () => {
    expect(professionalsForService({ professionals: [], packPrices: [] }, ['ana', 'bia'])).toEqual([
      'ana',
      'bia',
    ])
  })

  it('com lista: só os da lista, na ordem dada', () => {
    expect(professionalsForService(rows, ['bia', 'rui', 'ana'])).toEqual(['rui', 'ana'])
  })

  it('preço por profissional só com preço próprio (avulso ou pack)', () => {
    expect(isPricedPerProfessional(rows)).toBe(true)
    expect(
      isPricedPerProfessional({
        professionals: [{ userId: 'ana', singlePriceCents: null }],
        packPrices: [],
      }),
    ).toBe(false)
  })
})
