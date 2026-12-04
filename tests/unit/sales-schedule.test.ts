import { describe, expect, it } from 'vitest'
import { weeklySlots } from '@/lib/sales/schedule'

const P = 'p0000000-0000-4000-8000-000000000001'
const Q = 'p0000000-0000-4000-8000-000000000002'
const iso = (slots: { startsAt: Date }[]) => slots.map((s) => s.startsAt.toISOString())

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
