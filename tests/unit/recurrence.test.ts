import { describe, expect, it } from 'vitest'
import {
  FIXED_COUNTS,
  MAX_OCCURRENCES,
  RECURRENCE_INTERVALS,
  addMonthsClamped,
  expandFixed,
  expandInstallments,
} from '@/lib/finance/recurrence'

describe('addMonthsClamped', () => {
  it('mantém o dia de origem e corta no fim do mês', () => {
    expect(addMonthsClamped('2027-01-31', 1)).toBe('2027-02-28')
    expect(addMonthsClamped('2028-01-31', 1)).toBe('2028-02-29')
    expect(addMonthsClamped('2027-01-31', 2)).toBe('2027-03-31')
  })

  it('atravessa o ano e aceita zero', () => {
    expect(addMonthsClamped('2027-12-15', 1)).toBe('2028-01-15')
    expect(addMonthsClamped('2027-03-31', 0)).toBe('2027-03-31')
    expect(addMonthsClamped('2028-02-29', 12)).toBe('2029-02-28')
  })

  it('recusa data que não existe', () => {
    expect(() => addMonthsClamped('2027-02-30', 1)).toThrow(RangeError)
    expect(() => addMonthsClamped('amanhã', 1)).toThrow(RangeError)
    expect(() => addMonthsClamped('2027-01-01', 1.5)).toThrow(RangeError)
  })
})

describe('expandFixed', () => {
  const first = { dueDate: '2027-01-31', amountCents: 80000 }

  it('mensal: 12 ocorrências, com o dia de origem em cada mês que o tem', () => {
    const list = expandFixed(first, 'monthly')
    expect(list).toHaveLength(12)
    expect(list[0]).toEqual({ dueDate: '2027-01-31', amountCents: 80000, n: 1 })
    expect(list[1].dueDate).toBe('2027-02-28')
    expect(list[2].dueDate).toBe('2027-03-31')
    expect(list[11]).toEqual({ dueDate: '2027-12-31', amountCents: 80000, n: 12 })
  })

  it('quantidades por intervalo', () => {
    expect(FIXED_COUNTS).toEqual({
      weekly: 52,
      biweekly: 26,
      monthly: 12,
      bimonthly: 6,
      quarterly: 4,
      semiannual: 2,
      annual: 2,
    })
    for (const interval of RECURRENCE_INTERVALS) {
      expect(expandFixed(first, interval)).toHaveLength(FIXED_COUNTS[interval])
      expect(FIXED_COUNTS[interval]).toBeLessThanOrEqual(MAX_OCCURRENCES)
    }
  })

  it('datas de cada intervalo', () => {
    const from = { dueDate: '2027-01-15', amountCents: 100 }
    const second = (i: Parameters<typeof expandFixed>[1]) => expandFixed(from, i)[1].dueDate
    expect(second('weekly')).toBe('2027-01-22')
    expect(second('biweekly')).toBe('2027-01-29')
    expect(second('monthly')).toBe('2027-02-15')
    expect(second('bimonthly')).toBe('2027-03-15')
    expect(second('quarterly')).toBe('2027-04-15')
    expect(second('semiannual')).toBe('2027-07-15')
    expect(second('annual')).toBe('2028-01-15')
  })

  it('semanal atravessa a troca de horário sem pular dia', () => {
    const list = expandFixed({ dueDate: '2027-03-22', amountCents: 100 }, 'weekly')
    expect(list[1].dueDate).toBe('2027-03-29')
    expect(list[51].dueDate).toBe('2028-03-13')
  })
})

describe('expandInstallments', () => {
  it('mensais, com o centavo que sobra na última', () => {
    expect(expandInstallments(100000, '2027-01-15', 3)).toEqual([
      { dueDate: '2027-01-15', amountCents: 33333, n: 1 },
      { dueDate: '2027-02-15', amountCents: 33333, n: 2 },
      { dueDate: '2027-03-15', amountCents: 33334, n: 3 },
    ])
    expect(expandInstallments(65000, '2027-01-31', 3).map((p) => p.amountCents)).toEqual([
      21666, 21666, 21668,
    ])
    expect(expandInstallments(65000, '2027-01-31', 3).map((p) => p.dueDate)).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
    ])
  })

  it('recusa mais ocorrências do que o banco grava e parcela de valor zero', () => {
    expect(() => expandInstallments(100000, '2027-01-15', 61)).toThrow(RangeError)
    expect(() => expandInstallments(2, '2027-01-15', 3)).toThrow(RangeError)
    expect(() => expandInstallments(100000, '2027-01-15', 0)).toThrow(RangeError)
  })
})
