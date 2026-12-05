import { describe, expect, it } from 'vitest'
import { toUtc } from '@/lib/agenda/time'

const at = (iso: string) => new Date(iso)

describe('toUtc', () => {
  it('dia e hora comuns no fuso da clínica', () => {
    expect(toUtc('2027-03-10', '14:00', 'Europe/Lisbon')).toEqual(at('2027-03-10T14:00:00.000Z'))
  })

  it('um minuto antes do relógio adiantar ainda existe', () => {
    expect(toUtc('2027-03-28', '00:59', 'Europe/Lisbon')).toEqual(at('2027-03-28T00:59:00.000Z'))
  })

  it('a hora que o relógio adiantou não existe', () => {
    for (const time of ['01:00', '01:30']) {
      expect(() => toUtc('2027-03-28', time, 'Europe/Lisbon')).toThrow('invalid_local_time')
    }
  })

  it('a primeira hora depois do salto de primavera', () => {
    expect(toUtc('2027-03-28', '02:00', 'Europe/Lisbon')).toEqual(at('2027-03-28T01:00:00.000Z'))
  })

  it('um minuto antes do relógio atrasar', () => {
    expect(toUtc('2027-10-31', '00:59', 'Europe/Lisbon')).toEqual(at('2027-10-30T23:59:00.000Z'))
  })

  it('a hora repetida vale o primeiro instante', () => {
    expect(toUtc('2027-10-31', '01:30', 'Europe/Lisbon')).toEqual(at('2027-10-31T00:30:00.000Z'))
  })

  it('depois da hora repetida', () => {
    expect(toUtc('2027-10-31', '02:00', 'Europe/Lisbon')).toEqual(at('2027-10-31T02:00:00.000Z'))
  })

  it('fuso com deslocamento negativo em São Paulo', () => {
    expect(toUtc('2027-03-10', '22:30', 'America/Sao_Paulo')).toEqual(
      at('2027-03-11T01:30:00.000Z'),
    )
  })

  it('fuso com deslocamento de meia hora em Kolkata', () => {
    expect(toUtc('2027-01-01', '12:00', 'Asia/Kolkata')).toEqual(at('2027-01-01T06:30:00.000Z'))
  })

  it('hora inexistente em Nova York', () => {
    expect(() => toUtc('2027-03-14', '02:30', 'America/New_York')).toThrow('invalid_local_time')
    expect(toUtc('2027-03-14', '03:00', 'America/New_York')).toEqual(at('2027-03-14T07:00:00Z'))
  })

  it('hora repetida em Nova York vale a primeira', () => {
    expect(toUtc('2027-11-07', '01:30', 'America/New_York')).toEqual(at('2027-11-07T05:30:00Z'))
  })

  it('Açores: meia-noite que não existe no salto de primavera', () => {
    expect(() => toUtc('2027-03-28', '00:30', 'Atlantic/Azores')).toThrow('invalid_local_time')
    expect(toUtc('2027-03-28', '01:00', 'Atlantic/Azores')).toEqual(at('2027-03-28T01:00:00Z'))
  })

  it('Açores: meia-noite repetida vale a primeira', () => {
    expect(toUtc('2027-10-31', '00:30', 'Atlantic/Azores')).toEqual(at('2027-10-31T00:30:00Z'))
  })

  it('salto de meia hora em Lord Howe: hora repetida vale a primeira', () => {
    expect(toUtc('2027-04-04', '01:45', 'Australia/Lord_Howe')).toEqual(
      at('2027-04-03T14:45:00Z'),
    )
  })

  it('meia-noite e último minuto do dia', () => {
    expect(toUtc('2027-06-15', '00:00', 'Europe/Lisbon')).toEqual(at('2027-06-14T23:00:00Z'))
    expect(toUtc('2027-06-15', '23:59', 'Europe/Lisbon')).toEqual(at('2027-06-15T22:59:00Z'))
  })

  it('devolve um Date comum, não um TZDate', () => {
    const result = toUtc('2027-03-10', '14:00', 'Europe/Lisbon')
    expect(Object.getPrototypeOf(result)).toBe(Date.prototype)
  })

  it('recusa formato de hora inválido', () => {
    for (const time of ['9:00', '24:00', '12:60', '14:0', '14:000', '', '14h00']) {
      expect(() => toUtc('2027-03-10', time, 'Europe/Lisbon')).toThrow('invalid_local_time')
    }
  })

  it('recusa formato de dia inválido ou dia que não existe', () => {
    for (const day of ['2027-02-29', '2027-13-01', '01/12/2027', '', '2027-3-1', '2027-04-31']) {
      expect(() => toUtc(day, '12:00', 'Europe/Lisbon')).toThrow('invalid_local_time')
    }
  })
})
