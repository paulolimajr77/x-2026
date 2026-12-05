import { describe, expect, it } from 'vitest'
import { ageInYears, parseRecordParams } from '@/lib/patients/record'

describe('parseRecordParams', () => {
  it('defaults', () => {
    expect(parseRecordParams({})).toEqual({ tab: 'appointments', order: 'desc', page: 1 })
  })
  it('invalid tab falls back', () => {
    expect(parseRecordParams({ aba: 'nope' }).tab).toBe('appointments')
  })
  it('only allowed tabs', () => {
    expect(parseRecordParams({ aba: 'finance' }, ['appointments', 'sales']).tab).toBe(
      'appointments',
    )
    expect(parseRecordParams({ aba: 'sales' }, ['appointments', 'sales']).tab).toBe('sales')
  })
  it('order and page', () => {
    expect(parseRecordParams({ ordem: 'asc', pagina: '3' })).toEqual({
      tab: 'appointments',
      order: 'asc',
      page: 3,
    })
  })
  it('invalid page defaults', () => {
    expect(parseRecordParams({ pagina: '0' }).page).toBe(1)
    expect(parseRecordParams({ pagina: 'abc' }).page).toBe(1)
  })
})

describe('ageInYears', () => {
  it('basic', () => {
    expect(ageInYears('2000-01-01', '2024-01-01')).toBe(24)
    expect(ageInYears('2000-01-02', '2024-01-01')).toBe(23)
  })
  it('leap day included', () => {
    expect(ageInYears('2000-02-29', '2004-02-28')).toBe(3)
    expect(ageInYears('2000-02-29', '2004-02-29')).toBe(4)
    expect(ageInYears('2000-02-29', '2003-02-28')).toBe(3)
  })
  it('invalid returns null', () => {
    expect(ageInYears('bad', '2024-01-01')).toBeNull()
  })
})
