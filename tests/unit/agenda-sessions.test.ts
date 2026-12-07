// Números das sessões de um pacote (tarefa 1.14b): os ids vão ao banco em lotes de no máximo 500
// e o que volta vira um mapa por atendimento. Só funções puras.
import { describe, expect, it } from 'vitest'
import { chunk, sessionMap, SESSION_CHUNK, loadSessionNumbers } from '@/lib/agenda/sessions'

describe('chunk', () => {
  it('lista vazia não gera grupo', () => {
    expect(chunk([])).toEqual([])
  })

  it('um grupo quando tudo cabe no limite', () => {
    expect(chunk(['a', 'b', 'c'], 5)).toEqual([['a', 'b', 'c']])
  })

  it('quebra em grupos do tamanho máximo, preservando a ordem', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(chunk([1, 2, 3, 4], 2)).toEqual([
      [1, 2],
      [3, 4],
    ])
  })

  it('o padrão é o limite do pedido: 500', () => {
    expect(SESSION_CHUNK).toBe(500)
    const groups = chunk(Array.from({ length: 1200 }, (_, i) => i))
    expect(groups.map((group) => group.length)).toEqual([500, 500, 200])
    expect(groups[0][0]).toBe(0)
    expect(groups[2][199]).toBe(1199)
  })

  it('exatamente o limite continua um grupo só', () => {
    expect(chunk(Array.from({ length: 500 }, (_, i) => i))).toHaveLength(1)
  })

  it('não muda a lista recebida', () => {
    const ids = Object.freeze(['a', 'b', 'c'])
    expect(chunk(ids, 2)).toEqual([['a', 'b'], ['c']])
    expect(ids).toEqual(['a', 'b', 'c'])
  })

  it('tamanho inválido é recusado', () => {
    expect(() => chunk(['a'], 0)).toThrow('invalid_chunk')
    expect(() => chunk(['a'], 1.5)).toThrow('invalid_chunk')
  })
})

describe('sessionMap', () => {
  it('sem linhas: mapa vazio', () => {
    expect(sessionMap([]).size).toBe(0)
  })

  it('cada atendimento recebe o número e o total', () => {
    const map = sessionMap([
      { appointment_id: 'a', session_number: 1, session_total: 5 },
      { appointment_id: 'b', session_number: 2, session_total: 5 },
    ])
    expect(map.get('a')).toEqual({ number: 1, total: 5 })
    expect(map.get('b')).toEqual({ number: 2, total: 5 })
    expect(map.get('c')).toBeUndefined()
  })

  it('usa o que o banco devolveu, sem recalcular', () => {
    expect(
      sessionMap([{ appointment_id: 'a', session_number: 4, session_total: 5 }]).get('a'),
    ).toEqual({ number: 4, total: 5 })
  })

  it('linha repetida: vale a última', () => {
    const map = sessionMap([
      { appointment_id: 'a', session_number: 1, session_total: 5 },
      { appointment_id: 'a', session_number: 2, session_total: 5 },
    ])
    expect(map.get('a')).toEqual({ number: 2, total: 5 })
  })
})

describe('loadSessionNumbers', () => {
  const row = { appointment_id: 'a', session_number: 2, session_total: 5 }

  it('junta os lotes', async () => {
    const map = await loadSessionNumbers(
      ['a'],
      async () => ({ data: [row], error: null }),
      () => {},
    )
    expect(map.get('a')).toEqual({ number: 2, total: 5 })
  })

  it('erro do banco não derruba a tela: sem número, e o erro é registrado', async () => {
    const failures: string[] = []
    const map = await loadSessionNumbers(
      ['a'],
      async () => ({ data: null, error: { message: 'boom' } }),
      (error) => failures.push(error.message),
    )
    expect(map.size).toBe(0)
    expect(failures).toEqual(['boom'])
  })

  it('chamada que estoura também não derruba', async () => {
    const failures: string[] = []
    const map = await loadSessionNumbers(
      ['a'],
      async () => {
        throw new Error('rede')
      },
      (error) => failures.push(error.message),
    )
    expect(map.size).toBe(0)
    expect(failures).toEqual(['rede'])
  })
})
