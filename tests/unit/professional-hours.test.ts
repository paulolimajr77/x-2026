import { describe, expect, it } from 'vitest'
import {
  fitsPeriods,
  professionalPeriodsOn,
  slotIssues,
  type ProfessionalPeriod,
  type SlotContext,
} from '@/lib/agenda/slots'
import { parseProfessionalHoursForm } from '@/lib/clinic/hours'
import type { BusinessHours } from '@/lib/clinic/holidays'

// Clínica aberta o dia todo, para os avisos do horário da clínica não se misturarem com o do profissional.
const hours: BusinessHours[] = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  is_open: true,
  opens_at: '00:00:00',
  closes_at: '23:59:00',
}))

const tuesday: ProfessionalPeriod[] = [
  { weekday: 2, opens_at: '08:00', closes_at: '12:00' },
  { weekday: 2, opens_at: '17:00:00', closes_at: '20:00:00' },
]

const ctx = (professionalHours?: Record<string, ProfessionalPeriod[]>): SlotContext => ({
  tz: 'Europe/Lisbon',
  hours,
  holidays: [],
  existing: [],
  blocks: [],
  groupServiceIds: new Set(),
  professionalHours,
})

// 05/01/2027 é terça e 06/01/2027 é quarta; no inverno Lisboa está em UTC.
const input = (startsAt: string, durationMin = 60, professionalId = 'ana') => ({
  startsAt: new Date(startsAt),
  durationMin,
  professionalId,
  serviceId: 'fisio',
})

describe('slotIssues com horário do profissional', () => {
  const withAna = ctx({ ana: tuesday })

  it('cabe num período: sem aviso', () => {
    expect(slotIssues(input('2027-01-05T08:00:00Z', 240), withAna)).toEqual([])
    expect(slotIssues(input('2027-01-05T11:00:00Z'), withAna)).toEqual([])
    expect(slotIssues(input('2027-01-05T17:00:00Z'), withAna)).toEqual([])
  })

  it('dia sem período (quarta): professional_off', () => {
    expect(slotIssues(input('2027-01-06T10:00:00Z'), withAna)).toContain('professional_off')
  })

  it('começa antes do primeiro período', () => {
    expect(slotIssues(input('2027-01-05T07:30:00Z'), withAna)).toContain('professional_off')
  })

  it('termina depois do último período', () => {
    expect(slotIssues(input('2027-01-05T19:30:00Z'), withAna)).toContain('professional_off')
  })

  it('dentro do intervalo entre dois períodos', () => {
    expect(slotIssues(input('2027-01-05T14:00:00Z'), withAna)).toContain('professional_off')
  })

  it('atravessa o intervalo entre dois períodos', () => {
    expect(slotIssues(input('2027-01-05T11:30:00Z', 360), withAna)).toContain('professional_off')
    expect(slotIssues(input('2027-01-05T11:30:00Z', 60), withAna)).toContain('professional_off')
  })

  it('atravessa a meia-noite', () => {
    const late = ctx({ ana: [{ weekday: 2, opens_at: '20:00', closes_at: '23:59' }] })
    expect(slotIssues(input('2027-01-05T23:00:00Z', 30), late)).not.toContain('professional_off')
    expect(slotIssues(input('2027-01-05T23:00:00Z', 90), late)).toContain('professional_off')
  })

  it('o horário é o do fuso da clínica (horário de verão)', () => {
    // 26/10/2027 é terça e Lisboa está em UTC+1: 07:00 UTC = 08:00 local.
    expect(slotIssues(input('2027-10-26T07:00:00Z'), withAna)).toEqual([])
    expect(slotIssues(input('2027-10-26T06:30:00Z'), withAna)).toContain('professional_off')
    expect(slotIssues(input('2027-10-26T10:30:00Z'), withAna)).toContain('professional_off')
  })

  it('profissional fora de professionalHours segue só o horário da clínica', () => {
    expect(slotIssues(input('2027-01-06T10:00:00Z', 60, 'bia'), withAna)).toEqual([])
    expect(slotIssues(input('2027-01-06T10:00:00Z'), ctx())).toEqual([])
  })

  it('chave presente com lista vazia: não atende em dia nenhum', () => {
    const none = ctx({ ana: [] })
    expect(slotIssues(input('2027-01-05T09:00:00Z'), none)).toContain('professional_off')
    expect(slotIssues(input('2027-01-06T09:00:00Z'), none)).toContain('professional_off')
  })

  it('o horário de uma profissional não vale para outra', () => {
    const two = ctx({ ana: tuesday, bia: [] })
    expect(slotIssues(input('2027-01-05T09:00:00Z', 60, 'ana'), two)).toEqual([])
    expect(slotIssues(input('2027-01-05T09:00:00Z', 60, 'bia'), two)).toContain('professional_off')
  })
})

describe('professionalPeriodsOn e fitsPeriods', () => {
  const mixed: ProfessionalPeriod[] = [
    ...tuesday,
    { weekday: 4, opens_at: '09:00', closes_at: '10:00' },
  ]

  it('professionalPeriodsOn devolve só os períodos do dia da semana', () => {
    expect(professionalPeriodsOn(mixed, 2)).toEqual(tuesday)
    expect(professionalPeriodsOn(mixed, 4)).toEqual([
      { weekday: 4, opens_at: '09:00', closes_at: '10:00' },
    ])
    expect(professionalPeriodsOn(mixed, 3)).toEqual([])
  })

  it('fitsPeriods: cabe inteiro num único período (bordas incluídas)', () => {
    expect(fitsPeriods(tuesday, 2, 8 * 60, 12 * 60)).toBe(true)
    expect(fitsPeriods(tuesday, 2, 11 * 60, 12 * 60)).toBe(true)
    expect(fitsPeriods(tuesday, 2, 17 * 60, 20 * 60)).toBe(true)
  })

  it('fitsPeriods: recusa fora, no intervalo, atravessando e em dia sem período', () => {
    expect(fitsPeriods(tuesday, 2, 11 * 60 + 30, 12 * 60 + 30)).toBe(false)
    expect(fitsPeriods(tuesday, 2, 14 * 60, 15 * 60)).toBe(false)
    expect(fitsPeriods(tuesday, 2, 11 * 60, 18 * 60)).toBe(false)
    expect(fitsPeriods(tuesday, 2, 7 * 60, 9 * 60)).toBe(false)
    expect(fitsPeriods(tuesday, 3, 9 * 60, 10 * 60)).toBe(false)
    expect(fitsPeriods([], 2, 9 * 60, 10 * 60)).toBe(false)
  })
})

describe('parseProfessionalHoursForm', () => {
  const form = (periods: unknown) => {
    const f = new FormData()
    f.set('periods', typeof periods === 'string' ? periods : JSON.stringify(periods))
    return f
  }
  const p = (weekday: number, opens: string, closes: string) => ({ weekday, opens, closes })

  it('lista vazia é válida (não atende em dia nenhum)', () => {
    expect(parseProfessionalHoursForm(form([]))).toEqual({ ok: true, periods: [] })
  })

  it('1 período', () => {
    expect(parseProfessionalHoursForm(form([p(2, '08:00', '12:00')]))).toEqual({
      ok: true,
      periods: [p(2, '08:00', '12:00')],
    })
  })

  it('3 períodos no mesmo dia, separados', () => {
    const periods = [p(2, '08:00', '09:00'), p(2, '10:00', '11:00'), p(2, '12:30', '13:00')]
    expect(parseProfessionalHoursForm(form(periods))).toEqual({ ok: true, periods })
  })

  it('9 períodos no mesmo dia: tooManyPeriods', () => {
    const periods = Array.from({ length: 9 }, (_, i) =>
      p(2, `${String(6 + i).padStart(2, '0')}:00`, `${String(6 + i).padStart(2, '0')}:30`),
    )
    expect(parseProfessionalHoursForm(form(periods))).toEqual({
      ok: false,
      fieldErrors: { periods_2: 'tooManyPeriods' },
    })
  })

  it('8 períodos no mesmo dia são aceitos', () => {
    const periods = Array.from({ length: 8 }, (_, i) =>
      p(2, `${String(6 + i).padStart(2, '0')}:00`, `${String(6 + i).padStart(2, '0')}:30`),
    )
    expect(parseProfessionalHoursForm(form(periods))).toEqual({ ok: true, periods })
  })

  it('sobreposição: periodsOverlap no dia', () => {
    expect(
      parseProfessionalHoursForm(form([p(2, '08:00', '12:00'), p(2, '10:00', '14:00')])),
    ).toEqual({
      ok: false,
      fieldErrors: { periods_2: 'periodsOverlap' },
    })
  })

  it('encosto (12:00 e 12:00) também é sobreposição', () => {
    expect(
      parseProfessionalHoursForm(form([p(3, '08:00', '12:00'), p(3, '12:00', '14:00')])),
    ).toEqual({
      ok: false,
      fieldErrors: { periods_3: 'periodsOverlap' },
    })
  })

  it('dias diferentes não se sobrepõem', () => {
    const periods = [p(2, '08:00', '12:00'), p(3, '08:00', '12:00')]
    expect(parseProfessionalHoursForm(form(periods))).toEqual({ ok: true, periods })
  })

  it('fim antes do início ou igual: endBeforeStart no campo do período (posição no dia)', () => {
    expect(parseProfessionalHoursForm(form([p(2, '12:00', '08:00')]))).toEqual({
      ok: false,
      fieldErrors: { closes_2_0: 'endBeforeStart' },
    })
    expect(
      parseProfessionalHoursForm(form([p(2, '08:00', '09:00'), p(2, '10:00', '10:00')])),
    ).toEqual({
      ok: false,
      fieldErrors: { closes_2_1: 'endBeforeStart' },
    })
  })

  it('hora fora de HH:MM: invalidValue no campo certo', () => {
    expect(parseProfessionalHoursForm(form([p(2, '8h', '12:00')]))).toEqual({
      ok: false,
      fieldErrors: { opens_2_0: 'invalidValue' },
    })
    expect(parseProfessionalHoursForm(form([p(4, '08:00', '25:00')]))).toEqual({
      ok: false,
      fieldErrors: { closes_4_0: 'invalidValue' },
    })
  })

  it('JSON inválido, não-lista ou dia fora de 1..7: periods invalidValue', () => {
    const bad = { ok: false, fieldErrors: { periods: 'invalidValue' } }
    expect(parseProfessionalHoursForm(form('{nao e json'))).toEqual(bad)
    expect(parseProfessionalHoursForm(form({ weekday: 2 }))).toEqual(bad)
    expect(parseProfessionalHoursForm(form([p(0, '08:00', '09:00')]))).toEqual(bad)
    expect(parseProfessionalHoursForm(form([p(8, '08:00', '09:00')]))).toEqual(bad)
    expect(parseProfessionalHoursForm(new FormData())).toEqual(bad)
  })
})
