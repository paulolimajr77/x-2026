import { describe, expect, it } from 'vitest'
import { slotIssues, type ExistingAppt, type SlotContext } from '@/lib/agenda/slots'
import { effectiveHolidays, type BusinessHours } from '@/lib/clinic/holidays'

const hours: BusinessHours[] = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  is_open: weekday <= 5,
  opens_at: weekday <= 5 ? '08:00:00' : null,
  closes_at: weekday <= 5 ? '18:00:00' : null,
}))

const ctx = (extra: Partial<SlotContext> = {}): SlotContext => ({
  tz: 'Europe/Lisbon',
  hours,
  holidays: effectiveHolidays('PT', 2027, []),
  existing: [],
  blocks: [],
  groupServiceIds: new Set(),
  ...extra,
})

// 10/03/2027 é quarta-feira; em março Lisboa está em UTC.
const input = (startsAt: string, durationMin = 60) => ({
  startsAt: new Date(startsAt),
  durationMin,
  professionalId: 'ana',
  serviceId: 'fisio',
})

const appt = (extra: Partial<ExistingAppt> = {}): ExistingAppt => ({
  startsAt: new Date('2027-03-10T09:00:00Z'),
  endsAt: new Date('2027-03-10T10:00:00Z'),
  professionalId: 'ana',
  serviceId: 'fisio',
  status: 'scheduled',
  ...extra,
})

describe('slotIssues', () => {
  it('horário livre dentro do expediente: nada', () => {
    expect(slotIssues(input('2027-03-10T09:00:00Z'), ctx())).toEqual([])
    expect(slotIssues(input('2027-03-10T17:00:00Z'), ctx())).toEqual([])
  })

  it('feriado (25/12/2027 em Portugal)', () => {
    expect(slotIssues(input('2027-12-25T09:00:00Z'), ctx())).toContain('holiday')
  })

  it('feriado em dia útil avisa só o feriado', () => {
    // 01/12/2027 é quarta-feira.
    expect(slotIssues(input('2027-12-01T09:00:00Z'), ctx())).toEqual(['holiday'])
  })

  it('sábado fechado', () => {
    expect(slotIssues(input('2027-03-13T09:00:00Z'), ctx())).toEqual(['clinic_closed'])
  })

  it('antes de abrir ou depois de fechar', () => {
    expect(slotIssues(input('2027-03-10T07:30:00Z'), ctx())).toEqual(['outside_hours'])
    expect(slotIssues(input('2027-03-10T17:30:00Z'), ctx())).toEqual(['outside_hours'])
    expect(slotIssues(input('2027-03-10T23:30:00Z'), ctx())).toEqual(['outside_hours'])
  })

  it('o expediente é o do fuso da clínica', () => {
    const sp = ctx({ tz: 'America/Sao_Paulo', holidays: [] })
    expect(slotIssues(input('2027-03-10T11:00:00Z'), sp)).toEqual([]) // 08:00 em São Paulo
    expect(slotIssues(input('2027-03-10T10:30:00Z'), sp)).toEqual(['outside_hours'])
  })

  it('profissional ocupado (sobreposição); quem só encosta não ocupa', () => {
    const busy = ctx({ existing: [appt()] })
    expect(slotIssues(input('2027-03-10T09:30:00Z'), busy)).toEqual(['professional_busy'])
    expect(slotIssues(input('2027-03-10T08:30:00Z'), busy)).toEqual(['professional_busy'])
    expect(slotIssues(input('2027-03-10T10:00:00Z'), busy)).toEqual([])
    expect(slotIssues(input('2027-03-10T08:00:00Z'), busy)).toEqual([])
  })

  it('realizado e falta ocupam; desmarcado não; outro profissional não', () => {
    const at = input('2027-03-10T09:00:00Z')
    for (const status of ['done', 'no_show'] as const) {
      expect(slotIssues(at, ctx({ existing: [appt({ status })] }))).toEqual(['professional_busy'])
    }
    expect(slotIssues(at, ctx({ existing: [appt({ status: 'cancelled' })] }))).toEqual([])
    expect(slotIssues(at, ctx({ existing: [appt({ professionalId: 'bia' })] }))).toEqual([])
  })

  it('aula em grupo: mesmo serviço, profissional e início não é ocupado', () => {
    const group = ctx({ existing: [appt()], groupServiceIds: new Set(['fisio']) })
    expect(slotIssues(input('2027-03-10T09:00:00Z'), group)).toEqual([])
    // Início diferente ou outro serviço continuam ocupando.
    expect(slotIssues(input('2027-03-10T09:30:00Z'), group)).toEqual(['professional_busy'])
    const other = ctx({
      existing: [appt({ serviceId: 'pilates' })],
      groupServiceIds: new Set(['fisio', 'pilates']),
    })
    expect(slotIssues(input('2027-03-10T09:00:00Z'), other)).toEqual(['professional_busy'])
  })

  it('bloqueio do profissional', () => {
    const block = {
      startsAt: new Date('2027-03-10T12:00:00Z'),
      endsAt: new Date('2027-03-10T13:00:00Z'),
      professionalId: 'ana',
    }
    expect(slotIssues(input('2027-03-10T12:30:00Z'), ctx({ blocks: [block] }))).toEqual(['blocked'])
    expect(slotIssues(input('2027-03-10T13:00:00Z'), ctx({ blocks: [block] }))).toEqual([])
    expect(
      slotIssues(
        input('2027-03-10T12:30:00Z'),
        ctx({ blocks: [{ ...block, professionalId: 'bia' }] }),
      ),
    ).toEqual([])
  })

  it('vários avisos juntos, na mesma ordem', () => {
    const all = ctx({
      existing: [
        appt({
          startsAt: new Date('2027-03-10T07:00:00Z'),
          endsAt: new Date('2027-03-10T08:00:00Z'),
        }),
      ],
      blocks: [
        {
          startsAt: new Date('2027-03-10T07:00:00Z'),
          endsAt: new Date('2027-03-10T08:00:00Z'),
          professionalId: 'ana',
        },
      ],
    })
    expect(slotIssues(input('2027-03-10T07:30:00Z'), all)).toEqual([
      'outside_hours',
      'professional_busy',
      'blocked',
    ])
  })
})
