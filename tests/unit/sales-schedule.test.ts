import { describe, expect, it } from 'vitest'
import { toUtc } from '@/lib/agenda/time'
import { generateSlots, slotHourMissing, slotToAppointment } from '@/lib/sales/draft'
import { buildSalePayload } from '@/lib/sales/payload'
import { localInstant, weeklySlots } from '@/lib/sales/schedule'

const P = 'p0000000-0000-4000-8000-000000000001'
const Q = 'p0000000-0000-4000-8000-000000000002'
const iso = (slots: { startsAt: Date | null }[]) => slots.map((s) => s.startsAt?.toISOString())

describe('weeklySlots', () => {
  it('uma regra semanal: a partir do dia de início, em ordem, até a quantidade', () => {
    const slots = weeklySlots(
      [{ weekday: 1, time: '09:00', professionalId: P }],
      '2026-12-01',
      5,
      'Europe/Lisbon',
    )
    expect(iso(slots)).toEqual([
      '2026-12-07T09:00:00.000Z',
      '2026-12-14T09:00:00.000Z',
      '2026-12-21T09:00:00.000Z',
      '2026-12-28T09:00:00.000Z',
      '2027-01-04T09:00:00.000Z',
    ])
    expect(slots.every((s) => s.professionalId === P)).toBe(true)
  })

  it('duas regras: intercala segunda e quinta, contando o próprio dia de início', () => {
    const slots = weeklySlots(
      [
        { weekday: 1, time: '09:00', professionalId: P },
        { weekday: 4, time: '10:30', professionalId: Q, roomId: 'r1' },
      ],
      '2026-12-01',
      3,
      'Europe/Lisbon',
    )
    expect(iso(slots)).toEqual([
      '2026-12-03T10:30:00.000Z',
      '2026-12-07T09:00:00.000Z',
      '2026-12-10T10:30:00.000Z',
    ])
    expect(slots[0]).toMatchObject({ professionalId: Q, roomId: 'r1' })
    expect(slots[1].roomId).toBeUndefined()
  })

  it('o dia de início conta quando cai no dia da regra', () => {
    const slots = weeklySlots(
      [{ weekday: 2, time: '08:00', professionalId: P }],
      '2026-12-01',
      2,
      'UTC',
    )
    expect(iso(slots)).toEqual(['2026-12-01T08:00:00.000Z', '2026-12-08T08:00:00.000Z'])
  })

  it('a hora é a do fuso da clínica, inclusive no horário de verão', () => {
    const lisbon = weeklySlots(
      [{ weekday: 1, time: '09:00', professionalId: P }],
      '2027-07-05',
      1,
      'Europe/Lisbon',
    )
    expect(iso(lisbon)).toEqual(['2027-07-05T08:00:00.000Z'])
    const sp = weeklySlots(
      [{ weekday: 1, time: '09:00', professionalId: P }],
      '2027-07-05',
      1,
      'America/Sao_Paulo',
    )
    expect(iso(sp)).toEqual(['2027-07-05T12:00:00.000Z'])
  })

  it('duas regras no mesmo dia saem em ordem de hora', () => {
    const slots = weeklySlots(
      [
        { weekday: 1, time: '15:00', professionalId: P },
        { weekday: 1, time: '09:00', professionalId: Q },
      ],
      '2026-12-07',
      2,
      'UTC',
    )
    expect(iso(slots)).toEqual(['2026-12-07T09:00:00.000Z', '2026-12-07T15:00:00.000Z'])
  })

  it('sem regra ou sem quantidade, nada; regra inválida é recusada', () => {
    expect(weeklySlots([], '2026-12-01', 3, 'UTC')).toEqual([])
    expect(
      weeklySlots([{ weekday: 1, time: '09:00', professionalId: P }], '2026-12-01', 0, 'UTC'),
    ).toEqual([])
    expect(() =>
      weeklySlots([{ weekday: 8, time: '09:00', professionalId: P }], '2026-12-01', 1, 'UTC'),
    ).toThrow(RangeError)
    expect(() =>
      weeklySlots([{ weekday: 1, time: '9h', professionalId: P }], '2026-12-01', 1, 'UTC'),
    ).toThrow(RangeError)
    expect(() =>
      weeklySlots([{ weekday: 1, time: '09:00', professionalId: P }], '2026-02-30', 1, 'UTC'),
    ).toThrow(RangeError)
  })
})

// 1.41-9: a hora local da venda é conferida como a da agenda (toUtc). Em Lisboa, no domingo da
// entrada do horário de verão (29/03/2026) o relógio pula de 01:00 para 02:00: 01:30 não existe.
// Em 25/10/2026 (saída) 01:30 acontece duas vezes: vale o primeiro instante, como na agenda.
describe('hora que não existe / repetida (mudança de hora)', () => {
  const LISBON = 'Europe/Lisbon'
  const sunday = { weekday: 7, time: '01:30', professionalId: P }

  it('weeklySlots: a hora que não existe fica sem instante (sem linha gravável), e a série segue', () => {
    const slots = weeklySlots([sunday], '2026-03-22', 3, LISBON)
    expect(slots.map((s) => [s.day, s.time, s.startsAt?.toISOString() ?? null])).toEqual([
      ['2026-03-22', '01:30', '2026-03-22T01:30:00.000Z'],
      ['2026-03-29', '01:30', null],
      ['2026-04-05', '01:30', '2026-04-05T00:30:00.000Z'],
    ])
  })

  it('weeklySlots: na hora repetida vale o primeiro instante, igual ao da agenda', () => {
    const [, repeated] = weeklySlots([sunday], '2026-10-18', 2, LISBON)
    expect(repeated.startsAt?.toISOString()).toBe('2026-10-25T00:30:00.000Z')
    expect(repeated.startsAt?.toISOString()).toBe(
      toUtc('2026-10-25', '01:30', LISBON).toISOString(),
    )
  })

  it('localInstant: recusa a hora que não existe e dá o primeiro instante da repetida', () => {
    expect(() => localInstant('2026-03-29', '01:30', LISBON)).toThrow('invalid_local_time')
    expect(localInstant('2026-10-25', '01:30', LISBON).toISOString()).toBe(
      toUtc('2026-10-25', '01:30', LISBON).toISOString(),
    )
    expect(localInstant('2026-03-29', '02:30', LISBON).toISOString()).toBe(
      '2026-03-29T01:30:00.000Z',
    )
  })

  it('a lista da tela mantém a linha, avisa que a hora não existe e não a grava', () => {
    const slots = generateSlots(
      [{ weekday: 7, time: '01:30', professionalId: P, roomId: '' }],
      '2026-03-22',
      3,
      LISBON,
      null,
    )
    expect(slots.map((s) => s.day)).toEqual(['2026-03-22', '2026-03-29', '2026-04-05'])
    expect(slots.map((s) => slotHourMissing(s, LISBON))).toEqual([false, true, false])
    expect(slotToAppointment(slots[1], LISBON)).toBeNull()
    expect(slotToAppointment(slots[0], LISBON)?.startsAt.toISOString()).toBe(
      '2026-03-22T01:30:00.000Z',
    )
  })

  it('slotHourMissing: dia ou hora incompletos não são "hora que não existe"', () => {
    const base = { day: '2026-03-29', time: '01:30', professionalId: P, roomId: '' }
    expect(slotHourMissing(base, LISBON)).toBe(true)
    expect(slotHourMissing({ ...base, time: '' }, LISBON)).toBe(false)
    expect(slotHourMissing({ ...base, day: '' }, LISBON)).toBe(false)
    expect(slotHourMissing({ ...base, time: '02:30' }, LISBON)).toBe(false)
  })

  it('no servidor: o atendimento da hora que não existe não é gravado, os outros sim', () => {
    const { appointments } = buildSalePayload(
      {
        clientRequestId: 'c0000000-0000-4000-8000-0000000000c1',
        patientId: 'a0000000-0000-4000-8000-0000000000a1',
        serviceId: 'e0000000-0000-4000-8000-0000000000e1',
        kind: 'package',
        quantity: 5,
        packId: 'p5',
        paymentMode: 'upfront',
        schedule: [sunday],
      },
      {
        service: {
          id: 'e0000000-0000-4000-8000-0000000000e1',
          singlePriceCents: 15000,
          packageDiscountEnabled: true,
          sellsPackage: true,
          sellsPlan: false,
          planSessionsPerWeek: null,
        },
        tiers: [],
        packs: [{ id: 'p5', sessions: 5, totalCents: 65000, active: true, sort: 0 }],
        terms: [],
        tz: LISBON,
        today: '2026-03-22',
      },
    )
    expect(appointments.map((a) => a.startsAt)).toEqual([
      '2026-03-22T01:30:00.000Z',
      '2026-04-05T00:30:00.000Z',
      '2026-04-12T00:30:00.000Z',
      '2026-04-19T00:30:00.000Z',
    ])
  })
})
