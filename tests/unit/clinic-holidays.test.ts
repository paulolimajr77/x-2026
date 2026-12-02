// Feriados efetivos da clínica e "clínica fechada?" (tarefa 1.3). Datas fixas em 2027/2028.
import { describe, expect, it } from 'vitest'
import {
  effectiveHolidays,
  isClinicClosed,
  type BusinessHours,
  type ClinicHolidayRow,
} from '@/lib/clinic/holidays'

const row = (r: Partial<ClinicHolidayRow> & Pick<ClinicHolidayRow, 'kind'>): ClinicHolidayRow => ({
  holiday_key: null,
  name: null,
  month: null,
  day: null,
  ...r,
})

describe('effectiveHolidays', () => {
  it('PT 2027 sem linhas: 13 feriados nacionais', () => {
    const list = effectiveHolidays('PT', 2027, [])
    expect(list).toHaveLength(13)
    expect(list.every((h) => h.kind === 'national')).toBe(true)
    expect(list.map((h) => h.date)).toEqual([...list.map((h) => h.date)].sort())
  })

  it('national_off de corpus_christi: 12, sem 2027-05-27', () => {
    const list = effectiveHolidays('PT', 2027, [
      row({ kind: 'national_off', holiday_key: 'corpus_christi' }),
    ])
    expect(list).toHaveLength(12)
    expect(list.some((h) => h.date === '2027-05-27')).toBe(false)
  })

  it('suggested_on de carnival_tuesday: 2027-02-09 como suggested', () => {
    const list = effectiveHolidays('PT', 2027, [
      row({ kind: 'suggested_on', holiday_key: 'carnival_tuesday' }),
    ])
    expect(list).toHaveLength(14)
    expect(list.find((h) => h.date === '2027-02-09')).toEqual({
      date: '2027-02-09',
      kind: 'suggested',
      key: 'carnival_tuesday',
    })
  })

  it('suggested_on de chave que o país não sugere é ignorado', () => {
    const list = effectiveHolidays('PT', 2027, [row({ kind: 'suggested_on', holiday_key: 'xyz' })])
    expect(list).toHaveLength(13)
  })

  it('custom 13/06 aparece em 2027-06-13, com o nome', () => {
    const list = effectiveHolidays('PT', 2027, [
      row({ kind: 'custom', name: 'Feriado municipal', month: 6, day: 13 }),
    ])
    expect(list.find((h) => h.date === '2027-06-13')).toEqual({
      date: '2027-06-13',
      kind: 'custom',
      name: 'Feriado municipal',
    })
  })

  it('custom 29/02 não aparece em 2027 e aparece em 2028', () => {
    const custom = [row({ kind: 'custom', name: 'Bissexto', month: 2, day: 29 })]
    expect(effectiveHolidays('PT', 2027, custom).some((h) => h.kind === 'custom')).toBe(false)
    expect(effectiveHolidays('PT', 2028, custom).some((h) => h.date === '2028-02-29')).toBe(true)
  })

  it('resultado ordenado por data', () => {
    const list = effectiveHolidays('PT', 2027, [
      row({ kind: 'custom', name: 'A', month: 1, day: 2 }),
      row({ kind: 'suggested_on', holiday_key: 'carnival_tuesday' }),
    ])
    const dates = list.map((h) => h.date)
    expect(dates).toEqual([...dates].sort())
  })
})

const DEFAULT_HOURS: BusinessHours[] = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  is_open: weekday <= 5,
  opens_at: weekday <= 5 ? '08:00' : null,
  closes_at: weekday <= 5 ? '18:00' : null,
}))

describe('isClinicClosed', () => {
  const holidays = effectiveHolidays('PT', 2027, [])
  it('feriado nacional fecha (25/12/2027 é sábado, mas vale o feriado)', () => {
    expect(isClinicClosed('2027-12-25', DEFAULT_HOURS, holidays)).toEqual({
      closed: true,
      reason: 'holiday',
    })
  })
  it('sábado fechado: weekday_closed', () => {
    expect(isClinicClosed('2027-12-04', DEFAULT_HOURS, holidays)).toEqual({
      closed: true,
      reason: 'weekday_closed',
    })
  })
  it('segunda útil: aberto', () => {
    expect(isClinicClosed('2027-12-06', DEFAULT_HOURS, holidays)).toEqual({ closed: false })
  })
  it('dia da semana sem linha de horário conta como fechado', () => {
    expect(isClinicClosed('2027-12-06', [], holidays)).toEqual({
      closed: true,
      reason: 'weekday_closed',
    })
  })
  it('domingo é weekday 7', () => {
    expect(isClinicClosed('2027-12-05', DEFAULT_HOURS, holidays).reason).toBe('weekday_closed')
  })
})
