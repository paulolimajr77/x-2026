// Escapes de preço que o Deskcomm fechou (k, mil, emoji e numeral especial), nas duas moedas que a
// clínica usa. Casos de `trava-de-preco-em-dolar-peso-kwanza.test.ts` do Deskcomm.
import { describe, expect, it } from 'vitest'
import { lastroDoContexto, precosSemLastro } from '@/lib/agent/guards/lastro-comercial'
import { decidePromise, extractPromises } from '@/lib/agent/guards/promise/engine'
import pt from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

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
    ['2 mil reais', 'BRL', 'BRL:200000'],
    ['1 milhão de reais', 'BRL', 'BRL:100000000'],
    ['1 milhão de euros', 'EUR', 'EUR:100000000'],
    ['2 milhões de euros', 'EUR', 'EUR:200000000'],
    ['2k €', 'EUR', 'EUR:200000'],
    ['1 500 €', 'EUR', 'EUR:150000'],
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

describe('nada disto é preço', () => {
  const textos = [pt, ptPT].flatMap((m) => [
    m.agentTurn.handoffNotice,
    m.agentTurn.afterHoursNotice,
  ])
  it.each([
    'Tome 2x ao dia.',
    'Dia 15.10 às 14.30.',
    'Ligue +351 912 345 678.',
    'Mil desculpas.',
    'Já temos 2 mil pacientes.',
    // Textos que o próprio sistema envia (apresentação de fábrica e avisos).
    'Olá! Sou o assistente virtual da clínica. Vou ajudá-lo por aqui e, se precisar, chamo um elemento da equipa.',
    'Olá! Sou o assistente virtual da clínica. Vou ajudar você por aqui e, se precisar, chamo uma pessoa da equipe.',
    ...textos,
  ])('%s', (text) => {
    expect(extractPromises(text, 'EUR').filter((p) => p.kind === 'price')).toEqual([])
  })
})

describe('lastro em euro escrito por extenso', () => {
  const lastro = (material: string) =>
    lastroDoContexto({
      materialDaOrganizacao: [material],
      contexto: { contact: { name: null }, messages: [] },
      atual: { texto: null, remetente: null },
      memoriaDoModelo: [],
      moedaDaOrg: 'EUR',
    })
  it('o que o material diz em "mil" prova o mesmo valor', () => {
    expect(precosSemLastro('Fica em 2 mil euros.', lastro('Implante: 2 mil euros'))).toEqual([])
    expect(precosSemLastro('Fica em 2000 €.', lastro('Implante: 2 mil euros'))).toEqual([])
  })
  it('"€ 2" no material não prova "€ 2k"', () => {
    expect(precosSemLastro('Fica em € 2k.', lastro('Estacionamento: € 2'))).not.toEqual([])
  })
})
