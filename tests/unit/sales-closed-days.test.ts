import { describe, expect, it } from 'vitest'
import { closedDaysBetween } from '@/lib/sales/closed-days'

const weekdays = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  is_open: true,
  opens_at: '09:00',
  closes_at: '18:00',
}))
const hours = [
  ...weekdays,
  { weekday: 6, is_open: false, opens_at: null, closes_at: null },
  { weekday: 7, is_open: false, opens_at: null, closes_at: null },
]
const custom = {
  kind: 'custom' as const,
  holiday_key: null,
  name: 'Dia da clínica',
  month: 3,
  day: 17,
}

describe('closedDaysBetween', () => {
  it('fins de semana sem expediente e feriado próprio entram; dia útil comum não', () => {
    // 15/03/2027 é segunda; 17/03 é quarta (feriado próprio); 20 e 21 são sábado e domingo.
    expect(closedDaysBetween('2027-03-15', '2027-03-22', 'PT', hours, [custom])).toEqual([
      '2027-03-17',
      '2027-03-20',
      '2027-03-21',
    ])
  })

  it('feriado nacional do país fecha o dia; o que a clínica tirou (national_off) abre', () => {
    // 25/04/2027 (Dia da Liberdade) é domingo; 01/01/2027 (Ano Novo) é sexta.
    expect(closedDaysBetween('2027-01-01', '2027-01-01', 'PT', hours, [])).toEqual(['2027-01-01'])
    const off = {
      kind: 'national_off' as const,
      holiday_key: 'new_year',
      name: null,
      month: null,
      day: null,
    }
    expect(closedDaysBetween('2027-01-01', '2027-01-01', 'PT', hours, [off])).toEqual([])
  })

  it('a janela pode atravessar o ano', () => {
    const days = closedDaysBetween('2027-12-30', '2028-01-02', 'PT', hours, [])
    expect(days).toContain('2028-01-01')
  })

  it('sem horário cadastrado para o dia da semana, o dia conta como fechado', () => {
    expect(closedDaysBetween('2027-03-15', '2027-03-15', 'PT', [], [])).toEqual(['2027-03-15'])
  })
})
