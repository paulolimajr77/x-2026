import { describe, expect, it } from 'vitest'
import { dueLabel } from '@/lib/finance/due-label'

describe('dueLabel', () => {
  it('vencido: conta os dias de atraso', () => {
    expect(dueLabel('2027-03-01', '2027-03-10')).toEqual({ kind: 'overdue', days: 9 })
  })

  it('hoje: zero dias', () => {
    expect(dueLabel('2027-03-10', '2027-03-10')).toEqual({ kind: 'today', days: 0 })
  })

  it('próximo: de 1 a 30 dias à frente', () => {
    expect(dueLabel('2027-03-12', '2027-03-10')).toEqual({ kind: 'soon', days: 2 })
  })

  it('distante: 31 dias ou mais à frente', () => {
    expect(dueLabel('2027-05-01', '2027-03-10')).toEqual({ kind: 'date', days: 52 })
  })

  it('vira o mês e o ano', () => {
    expect(dueLabel('2027-03-01', '2027-02-28')).toEqual({ kind: 'soon', days: 1 })
    expect(dueLabel('2026-12-31', '2027-01-01')).toEqual({ kind: 'overdue', days: 1 })
  })

  it('respeita o ano bissexto', () => {
    expect(dueLabel('2028-03-01', '2028-02-28')).toEqual({ kind: 'soon', days: 2 })
  })

  it('fronteira entre próximo e distante', () => {
    expect(dueLabel('2027-04-09', '2027-03-10')).toEqual({ kind: 'soon', days: 30 })
    expect(dueLabel('2027-04-10', '2027-03-10')).toEqual({ kind: 'date', days: 31 })
  })

  it('não depende do horário de verão da máquina', () => {
    expect(dueLabel('2027-03-29', '2027-03-27')).toEqual({ kind: 'soon', days: 2 })
    expect(dueLabel('2027-10-31', '2027-10-30')).toEqual({ kind: 'soon', days: 1 })
  })

  it('recusa data que não existe ou fora do formato', () => {
    for (const invalid of ['2027-02-30', '2027-3-1', '']) {
      expect(() => dueLabel(invalid, '2027-03-10')).toThrow('invalid_date')
      expect(() => dueLabel('2027-03-10', invalid)).toThrow('invalid_date')
    }
  })
})
