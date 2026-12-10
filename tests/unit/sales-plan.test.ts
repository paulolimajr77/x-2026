import { describe, expect, it } from 'vitest'
import { planPeriod, planSessionCount, planSessionsApprox } from '@/lib/sales/plan'

describe('planPeriod', () => {
  it('o fim é o início mais os meses, menos um dia', () => {
    expect(planPeriod('2026-12-01', 1)).toEqual({ start: '2026-12-01', end: '2026-12-31' })
    expect(planPeriod('2026-12-01', 3)).toEqual({ start: '2026-12-01', end: '2027-02-28' })
    expect(planPeriod('2027-01-15', 12)).toEqual({ start: '2027-01-15', end: '2028-01-14' })
  })

  it('corta no fim do mês mais curto e atravessa o ano bissexto', () => {
    expect(planPeriod('2027-01-31', 1)).toEqual({ start: '2027-01-31', end: '2027-02-27' })
    expect(planPeriod('2028-01-31', 1).end).toBe('2028-02-28')
  })

  it('recusa data que não existe e meses fora de 1 a 12', () => {
    expect(() => planPeriod('2027-02-30', 1)).toThrow(RangeError)
    expect(() => planPeriod('2027-01-01', 0)).toThrow(RangeError)
    expect(() => planPeriod('2027-01-01', 13)).toThrow(RangeError)
    expect(() => planPeriod('2027-01-01', 1.5)).toThrow(RangeError)
  })
})

describe('planSessionCount', () => {
  it('sem dia escolhido: vezes por semana x semanas completas do período', () => {
    expect(planSessionCount(2, '2027-01-01', '2027-01-31')).toBe(8)
    expect(planSessionCount(2, '2026-12-01', '2026-12-31')).toBe(8)
    expect(planSessionCount(3, '2026-12-01', '2026-12-07')).toBe(3)
    expect(planSessionCount(3, '2026-12-01', '2026-12-08')).toBe(3)
    expect(planSessionCount(2, '2027-01-01', '2027-12-31')).toBe(104)
  })

  it('com dias escolhidos: quantas vezes cada dia cai de verdade no período', () => {
    // 12 meses de 01/01/2027, segunda (1) e quinta (4): 52 de cada.
    expect(planSessionCount(2, '2027-01-01', '2027-12-31', [1, 4])).toBe(104)
    // 01/12 a 31/12/2026, segunda e quarta: 4 segundas (7, 14, 21, 28) e 5 quartas (2, 9, 16, 23, 30).
    expect(planSessionCount(2, '2026-12-01', '2026-12-31', [1, 3])).toBe(9)
    // Sexta e sábado no ano de 2027 (começa numa sexta): 53 sextas e 52 sábados.
    expect(planSessionCount(2, '2027-01-01', '2027-12-31', [5, 6])).toBe(105)
  })

  it('o horário que falta para chegar às vezes por semana conta como semanas completas', () => {
    // 3 por semana, só a segunda escolhida: 4 segundas em janeiro/2027 + 2 x 4 semanas completas.
    expect(planSessionCount(3, '2027-01-01', '2027-01-31', [1])).toBe(12)
  })

  it('dois horários no mesmo dia da semana contam duas vezes por dia', () => {
    expect(planSessionCount(2, '2027-01-01', '2027-01-31', [1, 1])).toBe(8)
  })

  it('mais horários do que vezes por semana não entram na conta: recusa', () => {
    expect(() => planSessionCount(2, '2027-01-01', '2027-01-31', [1, 2, 3])).toThrow(RangeError)
  })

  it('recusa frequência inválida, dia da semana inválido e período invertido', () => {
    expect(() => planSessionCount(0, '2026-12-01', '2026-12-31')).toThrow(RangeError)
    expect(() => planSessionCount(2, '2026-12-31', '2026-12-01')).toThrow(RangeError)
    expect(() => planSessionCount(2, '2026-12-01', '2026-12-31', [8])).toThrow(RangeError)
  })
})

describe('planSessionsApprox', () => {
  it('semanas completas da duração x vezes por semana (resumo do cadastro)', () => {
    expect(planSessionsApprox(2, 1)).toBe(8)
    expect(planSessionsApprox(2, 12)).toBe(104)
    expect(planSessionsApprox(3, 3)).toBe(39)
  })
})
