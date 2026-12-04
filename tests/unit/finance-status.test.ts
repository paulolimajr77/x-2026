import { describe, expect, it } from 'vitest'
import {
  entryState,
  monthOf,
  paidAtFor,
  readMonth,
  shiftMonth,
  todayIn,
} from '@/lib/finance/status'

describe('todayIn', () => {
  const now = new Date('2027-03-10T02:30:00Z')
  it('o dia é o do fuso da clínica', () => {
    expect(todayIn('America/Sao_Paulo', now)).toBe('2027-03-09')
    expect(todayIn('Europe/Lisbon', now)).toBe('2027-03-10')
  })
})

describe('entryState', () => {
  const today = '2027-03-10'
  it('pendente: vencido, vence hoje ou a vencer', () => {
    expect(entryState({ status: 'pending', dueDate: '2027-03-09' }, today)).toBe('overdue')
    expect(entryState({ status: 'pending', dueDate: '2027-03-10' }, today)).toBe('due_today')
    expect(entryState({ status: 'pending', dueDate: '2027-03-11' }, today)).toBe('upcoming')
  })
  it('pago é pago, mesmo com vencimento passado', () => {
    expect(entryState({ status: 'paid', dueDate: '2026-01-01' }, today)).toBe('paid')
  })
})

describe('mês da tela', () => {
  it('lê ?mes=AAAA-MM e cai no mês de hoje quando o valor não serve', () => {
    expect(readMonth('2027-01', '2027-03-10')).toBe('2027-01')
    for (const bad of [undefined, '', '2027-13', '2027-1', 'x', ['2027-01'], '1800-01']) {
      expect(readMonth(bad, '2027-03-10')).toBe('2027-03')
    }
    expect(monthOf('2027-03-10')).toBe('2027-03')
  })
  it('anda para trás e para a frente atravessando o ano', () => {
    expect(shiftMonth('2027-01', -1)).toBe('2026-12')
    expect(shiftMonth('2027-12', 1)).toBe('2028-01')
  })
})

describe('paidAtFor', () => {
  const now = new Date('2027-03-10T02:30:00Z')
  it('recebido hoje (no fuso da clínica) fica com o instante de agora', () => {
    expect(paidAtFor('2027-03-09', 'America/Sao_Paulo', now)).toBe(now.toISOString())
  })
  it('outro dia fica ao meio-dia da clínica, e o dia volta o mesmo no fuso dela', () => {
    for (const [day, tz] of [
      ['2027-01-31', 'America/Sao_Paulo'],
      ['2027-03-28', 'Europe/Lisbon'],
      ['2027-10-31', 'Europe/Lisbon'],
    ]) {
      expect(todayIn(tz, new Date(paidAtFor(day, tz, now)))).toBe(day)
    }
    expect(paidAtFor('2027-07-01', 'Europe/Lisbon', now)).toBe('2027-07-01T11:00:00.000Z')
  })
})
