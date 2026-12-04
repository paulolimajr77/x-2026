import { describe, expect, it } from 'vitest'
import { planPeriod, planSessionCount } from '@/lib/sales/plan'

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
  it('vezes por semana x semanas (arredondando para cima) do período', () => {
    expect(planSessionCount(2, '2026-12-01', '2026-12-31')).toBe(10)
    expect(planSessionCount(3, '2026-12-01', '2026-12-07')).toBe(3)
    expect(planSessionCount(3, '2026-12-01', '2026-12-08')).toBe(6)
    expect(planSessionCount(1, '2026-12-01', '2026-12-01')).toBe(1)
  })

  it('recusa frequência inválida e período invertido', () => {
    expect(() => planSessionCount(0, '2026-12-01', '2026-12-31')).toThrow(RangeError)
    expect(() => planSessionCount(2, '2026-12-31', '2026-12-01')).toThrow(RangeError)
  })
})
