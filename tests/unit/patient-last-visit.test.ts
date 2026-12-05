import { describe, expect, it } from 'vitest'
import { daysSince } from '@/lib/patients/last-visit'

const at = (iso: string) => new Date(iso)

describe('daysSince', () => {
  it('São Paulo: conta dias civis, não horas', () => {
    expect(daysSince(at('2027-03-10T01:00:00Z'), at('2027-03-10T12:00:00Z'), 'America/Sao_Paulo')).toBe(
      1,
    )
  })

  it('Lisboa: dia de 23 horas ainda separa dois dias civis', () => {
    expect(daysSince(at('2027-03-27T23:30:00Z'), at('2027-03-28T23:30:00Z'), 'Europe/Lisbon')).toBe(
      2,
    )
  })

  it('Lisboa: mesmo dia local mesmo com o instante mais tarde que agora', () => {
    expect(daysSince(at('2027-03-10T20:00:00Z'), at('2027-03-10T08:00:00Z'), 'Europe/Lisbon')).toBe(
      0,
    )
  })

  it('Lisboa: instante no futuro devolve null', () => {
    expect(
      daysSince(at('2027-03-11T08:00:00Z'), at('2027-03-10T08:00:00Z'), 'Europe/Lisbon'),
    ).toBeNull()
  })

  it('atravessa a virada do ano', () => {
    expect(daysSince(at('2027-12-31T23:30:00Z'), at('2028-01-01T00:30:00Z'), 'Europe/Lisbon')).toBe(
      1,
    )
  })

  it('atravessa 29/02/2028', () => {
    expect(daysSince(at('2028-02-29T12:00:00Z'), at('2028-03-01T12:00:00Z'), 'Europe/Lisbon')).toBe(
      1,
    )
    expect(daysSince(at('2028-02-28T12:00:00Z'), at('2028-03-01T12:00:00Z'), 'Europe/Lisbon')).toBe(
      2,
    )
  })

  it('data inválida em qualquer lado devolve null', () => {
    const invalid = new Date('nao-e-data')
    expect(Number.isNaN(invalid.getTime())).toBe(true)
    expect(daysSince(invalid, at('2027-03-10T12:00:00Z'), 'Europe/Lisbon')).toBeNull()
    expect(daysSince(at('2027-03-10T12:00:00Z'), invalid, 'Europe/Lisbon')).toBeNull()
  })
})
