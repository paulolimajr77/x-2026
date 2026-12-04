import { describe, expect, it } from 'vitest'
import {
  HEADER_ALIASES,
  REQUIRED_COLUMNS,
  TEMPLATE_COLUMNS,
  mapHeaders,
  normalizeHeader,
} from '@/lib/import/columns'

describe('normalizeHeader', () => {
  it('apara, tira o asterisco final, minúsculas e acentos', () => {
    expect(normalizeHeader('  Telemóvel * ')).toBe('telemovel')
  })

  it('junta espaços repetidos', () => {
    expect(normalizeHeader('Código   Postal')).toBe('codigo postal')
  })

  it('o ordinal de Nº não é acento e fica', () => {
    expect(normalizeHeader('Nº')).toBe('nº')
  })
})

describe('mapHeaders', () => {
  it('casa títulos pt-BR e pt-PT e ignora coluna desconhecida', () => {
    expect(mapHeaders(['NIF', 'Nome*', 'TELEMOVEL', 'Coluna X'])).toEqual({
      columns: ['tax_id', 'name', 'phone', null],
      missing: [],
      duplicated: [],
    })
  })

  it('lista as obrigatórias ausentes na ordem de REQUIRED_COLUMNS', () => {
    const result = mapHeaders(['Email', 'Morada'])
    expect(result.missing).toEqual(['name', 'phone'])
    expect(result.missing).toEqual([...REQUIRED_COLUMNS])
  })

  it('vale a primeira ocorrência e as seguintes viram ignoradas e repetidas', () => {
    expect(mapHeaders(['Nome', 'Celular', 'Telefone', 'Nome completo'])).toEqual({
      columns: ['name', 'phone', null, null],
      missing: [],
      duplicated: ['phone', 'name'],
    })
  })
})

describe('catálogo de colunas', () => {
  it('tem 17 colunas, todas com alias, sem alias compartilhado', () => {
    expect(TEMPLATE_COLUMNS).toHaveLength(17)
    const vistos = new Map<string, string>()
    for (const column of TEMPLATE_COLUMNS) {
      const aliases = HEADER_ALIASES[column]
      expect(aliases.length).toBeGreaterThanOrEqual(1)
      for (const alias of aliases) {
        const key = normalizeHeader(alias)
        const anterior = vistos.get(key)
        expect(anterior === undefined || anterior === column).toBe(true)
        vistos.set(key, column)
      }
    }
  })
})
