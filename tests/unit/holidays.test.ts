import { describe, expect, it } from 'vitest'
import { getCountryConfig } from '@/lib/country'
import { easterSunday } from '@/lib/country/holidays'

const day = (d: Date) => d.toISOString().slice(0, 10)

describe('feriados', () => {
  it('Páscoa (Meeus/Butcher)', () => {
    expect(day(easterSunday(2027))).toBe('2027-03-28')
    expect(day(easterSunday(2026))).toBe('2026-04-05')
    expect(day(easterSunday(2024))).toBe('2024-03-31')
  })

  it('BR 2027: 10 nacionais, Sexta-feira Santa, e sugeridos Carnaval e Corpus Christi', () => {
    const br = getCountryConfig('BR')
    const national = br.nationalHolidays(2027)
    expect(national).toHaveLength(10)
    expect(national.find((h) => h.key === 'good_friday')?.date).toBe('2027-03-26')
    expect(national.find((h) => h.key === 'tiradentes')?.date).toBe('2027-04-21')
    const suggested = br.suggestedHolidays(2027)
    expect(suggested.filter((h) => h.key.startsWith('carnival')).map((h) => h.date)).toEqual([
      '2027-02-08',
      '2027-02-09',
    ])
    expect(suggested.find((h) => h.key === 'corpus_christi')?.date).toBe('2027-05-27')
  })

  it('PT 2027: 13 nacionais, com Corpo de Deus; sugerido só a terça de Carnaval', () => {
    const pt = getCountryConfig('PT')
    const national = pt.nationalHolidays(2027)
    expect(national).toHaveLength(13)
    expect(national.find((h) => h.key === 'corpus_christi')?.date).toBe('2027-05-27')
    expect(national.find((h) => h.key === 'easter')?.date).toBe('2027-03-28')
    expect(pt.suggestedHolidays(2027).map((h) => h.date)).toEqual(['2027-02-09'])
  })

  it('lista em ordem de data e sem datas repetidas', () => {
    for (const c of ['BR', 'PT'] as const) {
      const dates = getCountryConfig(c)
        .nationalHolidays(2028)
        .map((h) => h.date)
      expect([...dates].sort()).toEqual(dates)
      expect(new Set(dates).size).toBe(dates.length)
    }
  })
})
