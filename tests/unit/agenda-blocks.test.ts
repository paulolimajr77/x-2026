import { describe, expect, it } from 'vitest'
import {
  MAX_BLOCK_OCCURRENCES,
  countBlockOccurrences,
  expandBlockRepetition,
  type BlockRepetition,
} from '@/lib/agenda/blocks'

const at = (iso: string) => new Date(iso)

/** Terças de 2026-12-01 a 2026-12-29, 12:00–13:00, com o que o teste quiser trocar. */
function rep(over: Partial<BlockRepetition> = {}): BlockRepetition {
  return {
    weekdays: [2],
    from: '12:00',
    to: '13:00',
    startDate: '2026-12-01',
    endDate: '2026-12-29',
    ...over,
  }
}

const everyDay = [1, 2, 3, 4, 5, 6, 7]

describe('countBlockOccurrences', () => {
  it('conta os dias do período que caem nos dias da semana', () => {
    expect(countBlockOccurrences(rep())).toBe(5)
    expect(countBlockOccurrences(rep({ weekdays: [1, 2, 3, 4, 5] }))).toBe(21)
    expect(countBlockOccurrences(rep({ weekdays: everyDay }))).toBe(29)
  })

  it('dias repetidos contam uma vez só e a ordem não importa', () => {
    expect(countBlockOccurrences(rep({ weekdays: [2, 2] }))).toBe(
      countBlockOccurrences(rep({ weekdays: [2] })),
    )
    expect(countBlockOccurrences(rep({ weekdays: [5, 3, 2, 4, 1] }))).toBe(
      countBlockOccurrences(rep({ weekdays: [1, 2, 3, 4, 5] })),
    )
  })

  it('não depende do fuso nem da hora', () => {
    expect(countBlockOccurrences(rep({ from: '00:00', to: '00:01' }))).toBe(5)
    expect(countBlockOccurrences(rep({ from: '23:58', to: '23:59' }))).toBe(5)
  })

  it('mesmo dia: casa → 1; não casa → 0', () => {
    expect(countBlockOccurrences(rep({ startDate: '2026-12-01', endDate: '2026-12-01' }))).toBe(1)
    expect(countBlockOccurrences(rep({ startDate: '2026-12-02', endDate: '2026-12-02' }))).toBe(0)
  })

  it('período enorme responde rápido e nunca lança por limite', () => {
    const started = Date.now()
    const count = countBlockOccurrences(
      rep({ weekdays: everyDay, startDate: '1900-01-01', endDate: '2999-12-31' }),
    )
    expect(count).toBeGreaterThan(MAX_BLOCK_OCCURRENCES)
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('conta 366 e 367 dias seguidos', () => {
    expect(
      countBlockOccurrences(
        rep({ weekdays: everyDay, startDate: '2027-01-01', endDate: '2028-01-01' }),
      ),
    ).toBe(366)
    expect(
      countBlockOccurrences(
        rep({ weekdays: everyDay, startDate: '2027-01-01', endDate: '2028-01-02' }),
      ),
    ).toBe(367)
  })
})

describe('expandBlockRepetition', () => {
  it('terças em Lisboa no inverno, às 12:00 locais (UTC+0)', () => {
    const result = expandBlockRepetition(rep(), 'Europe/Lisbon')
    expect(result).toHaveLength(5)
    expect(result[0]).toEqual({
      startsAt: at('2026-12-01T12:00:00.000Z'),
      endsAt: at('2026-12-01T13:00:00.000Z'),
    })
    expect(result[4]).toEqual({
      startsAt: at('2026-12-29T12:00:00.000Z'),
      endsAt: at('2026-12-29T13:00:00.000Z'),
    })
    expect(result.every((o) => o.startsAt instanceof Date && o.endsAt instanceof Date)).toBe(true)
  })

  it('série de segunda a sexta atravessa o horário de verão sem mudar a hora local', () => {
    const result = expandBlockRepetition(
      rep({
        weekdays: [1, 2, 3, 4, 5],
        startDate: '2027-03-22',
        endDate: '2027-04-02',
      }),
      'Europe/Lisbon',
    )
    expect(result).toHaveLength(10)
    expect(result.slice(0, 5).map((o) => o.startsAt.toISOString())).toEqual([
      '2027-03-22T12:00:00.000Z',
      '2027-03-23T12:00:00.000Z',
      '2027-03-24T12:00:00.000Z',
      '2027-03-25T12:00:00.000Z',
      '2027-03-26T12:00:00.000Z',
    ])
    expect(result.slice(5).map((o) => o.startsAt.toISOString())).toEqual([
      '2027-03-29T11:00:00.000Z',
      '2027-03-30T11:00:00.000Z',
      '2027-03-31T11:00:00.000Z',
      '2027-04-01T11:00:00.000Z',
      '2027-04-02T11:00:00.000Z',
    ])
  })

  it('Lisboa no verão é UTC+1 e São Paulo é sempre UTC-3', () => {
    expect(
      expandBlockRepetition(
        rep({ startDate: '2027-07-06', endDate: '2027-07-06' }),
        'Europe/Lisbon',
      ),
    ).toEqual([
      { startsAt: at('2027-07-06T11:00:00.000Z'), endsAt: at('2027-07-06T12:00:00.000Z') },
    ])

    expect(
      expandBlockRepetition(
        rep({
          weekdays: [3],
          from: '08:00',
          to: '09:00',
          startDate: '2027-01-06',
          endDate: '2027-01-06',
        }),
        'America/Sao_Paulo',
      ),
    ).toEqual([
      { startsAt: at('2027-01-06T11:00:00.000Z'), endsAt: at('2027-01-06T12:00:00.000Z') },
    ])
  })

  it('resultado em ordem crescente de início', () => {
    const result = expandBlockRepetition(
      rep({ weekdays: [7, 1, 5, 3, 2], startDate: '2027-03-20', endDate: '2027-04-05' }),
      'Europe/Lisbon',
    )
    const times = result.map((o) => o.startsAt.getTime())
    expect(times).toEqual([...times].sort((a, b) => a - b))
  })

  it('366 dias exatos são permitidos', () => {
    const result = expandBlockRepetition(
      rep({ weekdays: everyDay, startDate: '2027-01-01', endDate: '2028-01-01' }),
      'Europe/Lisbon',
    )
    expect(result).toHaveLength(366)
    expect(result[0].startsAt).toEqual(at('2027-01-01T12:00:00.000Z'))
    expect(result[365].startsAt).toEqual(at('2028-01-01T12:00:00.000Z'))
  })

  it('367 dias lançam too_many_occurrences', () => {
    const r = rep({ weekdays: everyDay, startDate: '2027-01-01', endDate: '2028-01-02' })
    expect(countBlockOccurrences(r)).toBe(367)
    expect(() => expandBlockRepetition(r, 'Europe/Lisbon')).toThrow('too_many_occurrences')
  })

  it('período de 1100 anos lança rápido, sem montar a lista de dias', () => {
    const started = Date.now()
    expect(() =>
      expandBlockRepetition(
        rep({ weekdays: everyDay, startDate: '1900-01-01', endDate: '2999-12-31' }),
        'Europe/Lisbon',
      ),
    ).toThrow('too_many_occurrences')
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('hora que não existe é empurrada para depois do salto; fim antes do início pula a ocorrência', () => {
    // 28/03/2027 em Lisboa: 01:00 → 02:00.
    const skipped = expandBlockRepetition(
      rep({
        weekdays: [7],
        from: '01:30',
        to: '02:15',
        startDate: '2027-03-28',
        endDate: '2027-03-28',
      }),
      'Europe/Lisbon',
    )
    expect(skipped).toEqual([])
    expect(
      countBlockOccurrences(
        rep({
          weekdays: [7],
          from: '01:30',
          to: '02:15',
          startDate: '2027-03-28',
          endDate: '2027-03-28',
        }),
      ),
    ).toBe(1)
  })

  it('bloqueio dentro da hora que não existe não é pulado', () => {
    expect(
      expandBlockRepetition(
        rep({
          weekdays: [7],
          from: '01:15',
          to: '01:45',
          startDate: '2027-03-28',
          endDate: '2027-03-28',
        }),
        'Europe/Lisbon',
      ),
    ).toEqual([
      { startsAt: at('2027-03-28T01:15:00.000Z'), endsAt: at('2027-03-28T01:45:00.000Z') },
    ])
  })

  it('hora repetida vale a segunda vez (31/10/2027 em Lisboa)', () => {
    expect(
      expandBlockRepetition(
        rep({
          weekdays: [7],
          from: '01:30',
          to: '01:45',
          startDate: '2027-10-31',
          endDate: '2027-10-31',
        }),
        'Europe/Lisbon',
      ),
    ).toEqual([
      { startsAt: at('2027-10-31T01:30:00.000Z'), endsAt: at('2027-10-31T01:45:00.000Z') },
    ])
  })

  it('mesmo dia: casa → 1 ocorrência; não casa → 0', () => {
    expect(
      expandBlockRepetition(
        rep({ startDate: '2026-12-01', endDate: '2026-12-01' }),
        'Europe/Lisbon',
      ),
    ).toHaveLength(1)
    expect(
      expandBlockRepetition(
        rep({ startDate: '2026-12-02', endDate: '2026-12-02' }),
        'Europe/Lisbon',
      ),
    ).toHaveLength(0)
  })

  it('não muta a repetição recebida', () => {
    const weekdays: number[] = [2, 4]
    Object.freeze(weekdays)
    const r = Object.freeze(rep({ weekdays }))
    expect(() => expandBlockRepetition(r, 'Europe/Lisbon')).not.toThrow()
    expect(() => countBlockOccurrences(r)).not.toThrow()
    expect(r.weekdays).toEqual([2, 4])
  })
})

describe('validação da repetição', () => {
  const invalid = (over: Partial<BlockRepetition>) => rep(over)

  it('weekdays vazio', () => {
    expect(() => countBlockOccurrences(invalid({ weekdays: [] }))).toThrow('invalid_repetition')
    expect(() => expandBlockRepetition(invalid({ weekdays: [] }), 'Europe/Lisbon')).toThrow(
      'invalid_repetition',
    )
  })

  it('weekday fora de 1…7 ou não inteiro', () => {
    for (const weekdays of [[0], [8], [-1], [1.5], [2, 9]]) {
      expect(() => countBlockOccurrences(invalid({ weekdays }))).toThrow('invalid_repetition')
      expect(() => expandBlockRepetition(invalid({ weekdays }), 'Europe/Lisbon')).toThrow(
        'invalid_repetition',
      )
    }
  })

  it('from fora do formato ou da faixa', () => {
    for (const from of [
      '9:00',
      '09:0',
      '24:00',
      '12:60',
      '12:00:00',
      '',
      'abc',
      '008:00',
      '-1:00',
    ]) {
      expect(() => countBlockOccurrences(invalid({ from }))).toThrow('invalid_repetition')
      expect(() => expandBlockRepetition(invalid({ from }), 'Europe/Lisbon')).toThrow(
        'invalid_repetition',
      )
    }
  })

  it('to fora do formato ou da faixa', () => {
    for (const to of ['9:00', '09:0', '24:00', '12:60', '12:00:00', '', 'abc', '008:00', '-1:00']) {
      expect(() => countBlockOccurrences(invalid({ to }))).toThrow('invalid_repetition')
      expect(() => expandBlockRepetition(invalid({ to }), 'Europe/Lisbon')).toThrow(
        'invalid_repetition',
      )
    }
  })

  it('from >= to (o bloqueio não atravessa a meia-noite)', () => {
    for (const [from, to] of [
      ['13:00', '12:00'],
      ['12:00', '12:00'],
      ['23:00', '00:30'],
    ]) {
      expect(() => countBlockOccurrences(invalid({ from, to }))).toThrow('invalid_repetition')
      expect(() => expandBlockRepetition(invalid({ from, to }), 'Europe/Lisbon')).toThrow(
        'invalid_repetition',
      )
    }
  })

  it('startDate fora do formato ou de um dia que não existe', () => {
    for (const startDate of [
      '2026-13-01',
      '2026-00-10',
      '2026-1-01',
      '01/12/2026',
      '',
      '2026-12-00',
    ]) {
      expect(() => countBlockOccurrences(invalid({ startDate }))).toThrow('invalid_repetition')
      expect(() => expandBlockRepetition(invalid({ startDate }), 'Europe/Lisbon')).toThrow(
        'invalid_repetition',
      )
    }
  })

  it('endDate fora do formato ou de um dia que não existe', () => {
    for (const endDate of ['2027-02-29', '2026-13-01', '2026-4-30', '31/12/2026', '']) {
      expect(() => countBlockOccurrences(invalid({ endDate }))).toThrow('invalid_repetition')
      expect(() => expandBlockRepetition(invalid({ endDate }), 'Europe/Lisbon')).toThrow(
        'invalid_repetition',
      )
    }
  })

  it('dia que não existe no período inteiro (29/02 de ano não bissexto)', () => {
    expect(() => countBlockOccurrences(rep({ startDate: '2027-02-29' }))).toThrow(
      'invalid_repetition',
    )
    expect(() => countBlockOccurrences(rep({ endDate: '2027-02-29' }))).toThrow(
      'invalid_repetition',
    )
    // 29/02 de ano bissexto é válido.
    expect(
      countBlockOccurrences(
        rep({ weekdays: everyDay, startDate: '2028-02-29', endDate: '2028-02-29' }),
      ),
    ).toBe(1)
  })

  it('endDate antes de startDate', () => {
    expect(() =>
      countBlockOccurrences(rep({ startDate: '2026-12-29', endDate: '2026-12-01' })),
    ).toThrow('invalid_repetition')
    expect(() =>
      expandBlockRepetition(
        rep({ startDate: '2026-12-29', endDate: '2026-12-01' }),
        'Europe/Lisbon',
      ),
    ).toThrow('invalid_repetition')
  })
})
