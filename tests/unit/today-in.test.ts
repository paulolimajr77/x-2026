import { describe, expect, it } from 'vitest'
import { todayIn } from '@/lib/dates'

describe('hoje no fuso da clínica', () => {
  it('vira o dia conforme o fuso', () => {
    const now = new Date('2027-03-10T02:30:00Z')
    expect(todayIn('America/Sao_Paulo', now)).toBe('2027-03-09')
    expect(todayIn('Europe/Lisbon', now)).toBe('2027-03-10')
  })

  it('no horário de verão de Lisboa, 23h30 UTC já é o dia seguinte', () => {
    expect(todayIn('Europe/Lisbon', new Date('2027-07-10T23:30:00Z'))).toBe('2027-07-11')
  })
})
