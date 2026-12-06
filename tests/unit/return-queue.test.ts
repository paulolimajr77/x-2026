import { describe, expect, it } from 'vitest'
import {
  contactLabel,
  filterReturnRows,
  groupReturnRows,
  isValidNextContact,
  parseReturnParams,
} from '@/lib/patients/return-queue'

const UUID_V4 = 'a0000000-0000-4000-8000-00000000000a'
const UUID_V4_MAIUSCULO = 'A0000000-0000-4000-8000-00000000000A'

describe('parseReturnParams', () => {
  it('sem nada na URL cai no padrão', () => {
    expect(parseReturnParams({})).toEqual({
      view: 'queue',
      chip: 'queue',
      q: '',
      professional: null,
    })
  })

  it('aceita os valores válidos', () => {
    expect(
      parseReturnParams({ view: 'board', chip: '90_plus', q: '  Ana  ', professional: UUID_V4 }),
    ).toEqual({ view: 'board', chip: '90_plus', q: 'Ana', professional: UUID_V4 })
  })

  it('valor repetido (array) cai no padrão de cada campo', () => {
    expect(
      parseReturnParams({
        view: ['board', 'queue'],
        chip: ['90_plus', '0_30'],
        q: ['ana', 'beto'],
        professional: [UUID_V4, UUID_V4],
      }),
    ).toEqual({ view: 'queue', chip: 'queue', q: '', professional: null })
  })

  it('valor vazio ou desconhecido cai no padrão', () => {
    expect(parseReturnParams({ view: '', chip: '', q: '', professional: '' })).toEqual({
      view: 'queue',
      chip: 'queue',
      q: '',
      professional: null,
    })
    expect(parseReturnParams({ view: 'tabela', chip: 'todos' })).toMatchObject({
      view: 'queue',
      chip: 'queue',
    })
  })

  it('a busca é cortada em 80 caracteres depois do trim', () => {
    const longa = `  ${'a'.repeat(200)}  `
    expect(parseReturnParams({ q: longa }).q).toBe('a'.repeat(80))
  })

  it('o profissional só vale como UUID v1–v5 e volta em minúsculas', () => {
    expect(parseReturnParams({ professional: UUID_V4_MAIUSCULO }).professional).toBe(UUID_V4)
    expect(
      parseReturnParams({ professional: 'a0000000-0000-5000-8000-00000000000a' }).professional,
    ).toBe('a0000000-0000-5000-8000-00000000000a')
    expect(parseReturnParams({ professional: 'nao-e-uuid' }).professional).toBeNull()
    // Versão 6 não é aceita.
    expect(
      parseReturnParams({ professional: 'a0000000-0000-6000-8000-00000000000a' }).professional,
    ).toBeNull()
    // Sem o 8/9/a/b na variante não é UUID.
    expect(
      parseReturnParams({ professional: 'a0000000-0000-4000-7000-00000000000a' }).professional,
    ).toBeNull()
  })
})

describe('groupReturnRows', () => {
  const rows = [
    { id: '1', has_future_appointment: true },
    { id: '2', has_future_appointment: false },
    { id: '3', has_future_appointment: true },
    { id: '4', has_future_appointment: false },
  ]

  it('separa em dois grupos mantendo a ordem recebida', () => {
    const groups = groupReturnRows(rows)
    expect(groups.scheduled.map((r) => r.id)).toEqual(['1', '3'])
    expect(groups.needContact.map((r) => r.id)).toEqual(['2', '4'])
  })

  it('lista vazia devolve dois grupos vazios', () => {
    expect(groupReturnRows([])).toEqual({ scheduled: [], needContact: [] })
  })

  it('não mexe na lista original', () => {
    groupReturnRows(rows)
    expect(rows.map((r) => r.id)).toEqual(['1', '2', '3', '4'])
  })
})

describe('filterReturnRows', () => {
  const rows = [
    { id: 'a', bucket: '90_plus' as const },
    { id: 'b', bucket: '60_90' as const },
    { id: 'c', bucket: '30_60' as const },
    { id: 'd', bucket: '0_30' as const },
    { id: 'e', bucket: 'inactive' as const },
    { id: 'f', bucket: null },
  ]

  it('queue é 60_90 mais 90_plus, na ordem recebida', () => {
    expect(filterReturnRows(rows, 'queue').map((r) => r.id)).toEqual(['a', 'b'])
  })

  it('as fronteiras 59/89/90 caem nas faixas certas', () => {
    const fronts = [
      { id: 'd59', bucket: '30_60' as const },
      { id: 'd60', bucket: '60_90' as const },
      { id: 'd89', bucket: '60_90' as const },
      { id: 'd90', bucket: '90_plus' as const },
    ]
    expect(filterReturnRows(fronts, 'queue').map((r) => r.id)).toEqual(['d60', 'd89', 'd90'])
    expect(filterReturnRows(fronts, '30_60').map((r) => r.id)).toEqual(['d59'])
    expect(filterReturnRows(fronts, '90_plus').map((r) => r.id)).toEqual(['d90'])
  })

  it('cada outro chip é a própria faixa', () => {
    expect(filterReturnRows(rows, '90_plus').map((r) => r.id)).toEqual(['a'])
    expect(filterReturnRows(rows, '30_60').map((r) => r.id)).toEqual(['c'])
    expect(filterReturnRows(rows, '0_30').map((r) => r.id)).toEqual(['d'])
    expect(filterReturnRows(rows, 'inactive').map((r) => r.id)).toEqual(['e'])
  })

  it('sem faixa nunca entra, nem na fila', () => {
    expect(filterReturnRows(rows, 'queue').some((r) => r.id === 'f')).toBe(false)
    expect(filterReturnRows([{ bucket: null }], 'queue')).toEqual([])
  })
})

describe('contactLabel', () => {
  const TZ = 'Europe/Lisbon'

  it('sem contato', () => {
    expect(contactLabel(null, new Date('2026-07-15T10:00:00Z'), TZ)).toEqual({ kind: 'none' })
  })

  it('contato hoje no fuso da clínica', () => {
    const now = new Date('2026-07-15T10:00:00Z')
    expect(contactLabel('2026-07-15T08:00:00Z', now, TZ)).toEqual({ kind: 'today' })
  })

  it('23:30 de ontem em Lisboa é 1 dia, mesmo com o mesmo dia em UTC', () => {
    // Agora: 23:45 UTC de 14/07 = 00:45 de 15/07 em Lisboa (verão, UTC+1).
    const now = new Date('2026-07-14T23:45:00Z')
    // Contato: 22:30 UTC de 14/07 = 23:30 de 14/07 em Lisboa. Em UTC, o mesmo dia de `now`.
    expect(contactLabel('2026-07-14T22:30:00Z', now, TZ)).toEqual({ kind: 'days', days: 1 })
  })

  it('conta dias civis, não horas', () => {
    const now = new Date('2026-07-15T00:30:00Z')
    expect(contactLabel('2026-07-10T23:50:00Z', now, TZ)).toEqual({ kind: 'days', days: 4 })
  })

  it('data inválida vira sem contato', () => {
    expect(contactLabel('nao-e-data', new Date('2026-07-15T10:00:00Z'), TZ)).toEqual({
      kind: 'none',
    })
  })
})

describe('isValidNextContact', () => {
  const HOJE = '2027-03-10'

  it('formato AAAA-MM-DD, data real e hoje ou depois', () => {
    expect(isValidNextContact('2027-03-10', HOJE)).toBe(true)
    expect(isValidNextContact('2027-03-11', HOJE)).toBe(true)
    expect(isValidNextContact('2028-02-29', HOJE)).toBe(true)
  })

  it('recusa o passado', () => {
    expect(isValidNextContact('2027-03-09', HOJE)).toBe(false)
  })

  it('recusa data que não existe no calendário', () => {
    expect(isValidNextContact('2027-02-31', HOJE)).toBe(false)
    expect(isValidNextContact('2027-02-29', HOJE)).toBe(false)
    expect(isValidNextContact('2027-13-01', HOJE)).toBe(false)
    expect(isValidNextContact('2027-04-31', HOJE)).toBe(false)
  })

  it('recusa formato errado ou vazio', () => {
    expect(isValidNextContact('', HOJE)).toBe(false)
    expect(isValidNextContact('10/03/2027', HOJE)).toBe(false)
    expect(isValidNextContact('2027-3-10', HOJE)).toBe(false)
    expect(isValidNextContact('2027-03-10T00:00:00Z', HOJE)).toBe(false)
  })
})
