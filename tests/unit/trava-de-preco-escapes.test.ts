// Escapes de preço que o Deskcomm fechou (k, mil, emoji e numeral especial), nas duas moedas que a
// clínica usa. Casos de `trava-de-preco-em-dolar-peso-kwanza.test.ts` do Deskcomm.
import { describe, expect, it } from 'vitest'
import { decidePromise, extractPromises } from '@/lib/agent/guards/promise/engine'

const veta = (candidate: string, moeda: 'EUR' | 'BRL', minPriceCents: number) =>
  !decidePromise({ candidate, table: { minPriceCents }, moedaDaOrg: moeda }).allow

describe('escapes de preço', () => {
  it.each([
    ['R$ 2k', 'BRL', 'BRL:200000'],
    ['R$ 5 mil', 'BRL', 'BRL:500000'],
    ['€ 2k', 'EUR', 'EUR:200000'],
    ['2 mil euros', 'EUR', 'EUR:200000'],
    ['€2 mil', 'EUR', 'EUR:200000'],
    ['1,5 mil €', 'EUR', 'EUR:150000'],
    ['2 kits por 5 €', 'EUR', 'EUR:500'],
  ] as const)('%s é lido pelo valor inteiro', (text, moeda, expected) => {
    const lidos = extractPromises(text, moeda).map((p) => `${p.moeda ?? 'BRL'}:${p.value}`)
    expect(lidos).toContain(expected)
  })

  it.each([
    ['Fica por 🔟 euros.', 'EUR'],
    ['Fica por 💯 euros.', 'EUR'],
    ['Fica por € ⑩.', 'EUR'],
    ['Fica por 1\u200b0 €.', 'EUR'],
    ['Fica por € １０.', 'EUR'],
    ['Fica por R$ ½.', 'BRL'],
  ] as const)('%s não escapa do piso', (text, moeda) => {
    expect(veta(text, moeda, 500_000)).toBe(true)
  })
})
