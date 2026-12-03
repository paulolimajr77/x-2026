import { describe, expect, it } from 'vitest'
import { AGENDA_VIEWS, localParts, viewRange } from '@/lib/agenda/range'

const at = (iso: string) => new Date(iso)

describe('viewRange', () => {
  it('semana: de segunda a domingo, no fuso da clínica', () => {
    const r = viewRange('week', '2027-03-10', 'Europe/Lisbon')
    expect(r.days).toEqual([
      '2027-03-08',
      '2027-03-09',
      '2027-03-10',
      '2027-03-11',
      '2027-03-12',
      '2027-03-13',
      '2027-03-14',
    ])
    expect(r.from).toEqual(at('2027-03-08T00:00:00Z'))
    expect(r.to).toEqual(at('2027-03-15T00:00:00Z'))
  })

  it('semana: domingo e segunda são as pontas', () => {
    expect(viewRange('week', '2027-03-14', 'Europe/Lisbon').days[0]).toBe('2027-03-08')
    expect(viewRange('week', '2027-03-08', 'Europe/Lisbon').days[0]).toBe('2027-03-08')
  })

  it('semana em São Paulo começa às 03:00 UTC', () => {
    expect(viewRange('week', '2027-03-10', 'America/Sao_Paulo').from).toEqual(
      at('2027-03-08T03:00:00Z'),
    )
  })

  it('dia da mudança de hora em Lisboa tem 23 horas', () => {
    const r = viewRange('day', '2027-03-28', 'Europe/Lisbon')
    expect(r.days).toEqual(['2027-03-28'])
    expect(r.from).toEqual(at('2027-03-28T00:00:00Z'))
    expect(r.to).toEqual(at('2027-03-28T23:00:00Z'))
  })

  it('dia em que a hora volta tem 25 horas', () => {
    const r = viewRange('day', '2027-10-31', 'Europe/Lisbon')
    expect(r.from).toEqual(at('2027-10-30T23:00:00Z'))
    expect(r.to).toEqual(at('2027-11-01T00:00:00Z'))
  })

  it('Açores: dia sem meia-noite começa na primeira hora que existe', () => {
    const r = viewRange('day', '2027-03-28', 'Atlantic/Azores')
    expect(r.from).toEqual(at('2027-03-28T01:00:00Z'))
    expect(r.to).toEqual(at('2027-03-29T00:00:00Z'))
  })

  it('Açores: meia-noite repetida vale a primeira', () => {
    const r = viewRange('day', '2027-10-31', 'Atlantic/Azores')
    expect(r.from).toEqual(at('2027-10-31T00:00:00Z'))
    expect(r.to).toEqual(at('2027-11-01T01:00:00Z'))
  })

  it('3 dias: a partir da data, atravessando o ano', () => {
    const r = viewRange('three_days', '2027-12-31', 'Europe/Lisbon')
    expect(r.days).toEqual(['2027-12-31', '2028-01-01', '2028-01-02'])
    expect(r.to).toEqual(at('2028-01-03T00:00:00Z'))
  })

  it('mês: grade de 6 semanas começando na segunda', () => {
    const march = viewRange('month', '2027-03-10', 'Europe/Lisbon')
    expect(march.days).toHaveLength(42)
    expect(march.days[0]).toBe('2027-03-01')
    expect(march.days[41]).toBe('2027-04-11')
    expect(march.to).toEqual(at('2027-04-11T23:00:00Z'))

    // 1º de agosto de 2027 é domingo: a grade começa na segunda anterior.
    expect(viewRange('month', '2027-08-15', 'Europe/Lisbon').days[0]).toBe('2027-07-26')
  })

  it('salas é a visão de um dia', () => {
    expect(viewRange('rooms', '2027-03-10', 'Europe/Lisbon')).toEqual(
      viewRange('day', '2027-03-10', 'Europe/Lisbon'),
    )
  })

  it('não depende do fuso da máquina e lista as cinco visões', () => {
    expect(AGENDA_VIEWS).toEqual(['day', 'three_days', 'week', 'month', 'rooms'])
  })

  it('recusa data que não existe', () => {
    for (const bad of ['2027-02-30', '2027-13-01', '10/03/2027', '', '2027-3-1']) {
      expect(() => viewRange('day', bad, 'Europe/Lisbon')).toThrow(RangeError)
    }
  })
})

describe('localParts', () => {
  it('devolve o dia e os minutos no fuso da clínica', () => {
    expect(localParts(at('2027-06-10T23:30:00Z'), 'Europe/Lisbon')).toEqual({
      day: '2027-06-11',
      minutes: 30,
    })
    expect(localParts(at('2027-03-11T01:30:00Z'), 'America/Sao_Paulo')).toEqual({
      day: '2027-03-10',
      minutes: 22 * 60 + 30,
    })
  })
})
