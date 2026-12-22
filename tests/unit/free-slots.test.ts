// 2.11b-A PR B: o motor de horários livres da IA. A regra da verdade é slotIssues (a da tela).
import { describe, expect, it } from 'vitest'
import { freeSlots, type FreeSlotsInput } from '@/lib/agenda/free-slots'
import { slotIssues, type SlotContext } from '@/lib/agenda/slots'
import { toUtc } from '@/lib/agenda/time'
import { localParts } from '@/lib/agenda/range'

const PRO = 'pro-1'
const OTHER = 'pro-2'
const SVC = 'svc-1'
const TZ = 'Europe/Lisbon'
// 2027-03-01 é segunda-feira; weekday 1..7 (ISO)
const week = (open = '09:00', close = '18:00') =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    is_open: weekday <= 5,
    opens_at: weekday <= 5 ? open : null,
    closes_at: weekday <= 5 ? close : null,
  }))

const ctxOf = (extra: Partial<SlotContext> = {}): SlotContext => ({
  tz: TZ,
  hours: week(),
  holidays: [],
  existing: [],
  blocks: [],
  groupServiceIds: new Set(),
  professionalHours: {},
  ...extra,
})

const NOW = new Date('2027-02-28T09:00:00Z')
const base = (extra: Partial<FreeSlotsInput> = {}): FreeSlotsInput => ({
  serviceId: SVC,
  durationMin: 60,
  professionalIds: [PRO],
  fromDay: '2027-03-01',
  days: 1,
  max: 50,
  now: NOW,
  locale: 'pt-PT',
  ...extra,
})
const at = (day: string, time: string) => toUtc(day, time, TZ)
const times = (r: { slots: { startsAt: string }[] }) =>
  r.slots.map((s) => localParts(new Date(s.startsAt), TZ).minutes)

describe('freeSlots', () => {
  it('grade de 15 em 15 min ancorada na abertura; o atendimento cabe inteiro até o fechamento', () => {
    const r = freeSlots(base(), ctxOf())
    expect(times(r)[0]).toBe(9 * 60)
    expect(times(r).at(-1)).toBe(17 * 60) // 17:00 + 60 = 18:00
    expect(r.total).toBe(r.slots.length)
    expect(r.sobraram).toBe(0)
  })

  it('período que acaba às 18:00 não oferece 17:45 para 30 min', () => {
    const r = freeSlots(base({ durationMin: 30 }), ctxOf())
    expect(times(r).at(-1)).toBe(17 * 60 + 30)
  })

  it('o rótulo vem no fuso da clínica', () => {
    const r = freeSlots(base(), ctxOf())
    expect(r.slots[0].label).toMatch(/09:00/)
  })

  it('feriado, dia fechado e fim de semana não oferecem nada', () => {
    const holiday = ctxOf({ holidays: [{ date: '2027-03-01' } as SlotContext['holidays'][number]] })
    expect(freeSlots(base(), holiday).slots).toEqual([])
    expect(freeSlots(base({ fromDay: '2027-03-06' }), ctxOf()).slots).toEqual([])
  })

  it('bloqueio: nenhum horário livre em cima dele (ORDENS 43)', () => {
    const blocks = [
      {
        startsAt: at('2027-03-01', '10:00'),
        endsAt: at('2027-03-01', '12:00'),
        professionalId: PRO,
      },
    ]
    const r = freeSlots(base(), ctxOf({ blocks }))
    for (const s of r.slots) {
      const start = new Date(s.startsAt)
      expect(
        start < blocks[0].endsAt && new Date(start.getTime() + 3_600_000) > blocks[0].startsAt,
      ).toBe(false)
    }
    expect(times(r)).not.toContain(10 * 60 + 30)
    expect(times(r)).toContain(12 * 60)
  })

  it('bloqueio de dia inteiro até a meia-noite seguinte no fuso tira o dia todo', () => {
    const blocks = [
      {
        startsAt: at('2027-03-01', '00:00'),
        endsAt: at('2027-03-02', '00:00'),
        professionalId: PRO,
      },
    ]
    expect(freeSlots(base(), ctxOf({ blocks })).slots).toEqual([])
    expect(
      freeSlots(base({ fromDay: '2027-03-02' }), ctxOf({ blocks })).slots.length,
    ).toBeGreaterThan(0)
  })

  it('profissional com horário próprio: só dentro dele (e o da clínica não vale)', () => {
    const ctx = ctxOf({
      professionalHours: { [PRO]: [{ weekday: 1, opens_at: '10:00', closes_at: '12:00' }] },
    })
    const r = freeSlots(base(), ctx)
    expect(times(r)[0]).toBe(10 * 60)
    expect(times(r).at(-1)).toBe(11 * 60)
  })

  it('horário próprio MAIOR que o da clínica: hoje a regra da tela avisa e a IA não oferece fora do da clínica', () => {
    // A 1.48 (ORDENS 43) muda slotIssues; o motor herda sem mexer. Até lá: nunca além do horário da clínica.
    const ctx = ctxOf({
      professionalHours: { [PRO]: [{ weekday: 1, opens_at: '07:00', closes_at: '20:00' }] },
    })
    const r = freeSlots(base(), ctx)
    expect(times(r)[0]).toBe(9 * 60)
    expect(times(r).at(-1)).toBe(17 * 60)
    expect(times(freeSlots(base({ professionalIds: [OTHER] }), ctx))[0]).toBe(9 * 60)
  })

  it('horário próprio vazio = não atende; sem horário próprio = o da clínica', () => {
    expect(freeSlots(base(), ctxOf({ professionalHours: { [PRO]: [] } })).slots).toEqual([])
    expect(
      freeSlots(base({ professionalIds: [OTHER] }), ctxOf({ professionalHours: { [PRO]: [] } }))
        .slots.length,
    ).toBeGreaterThan(0)
  })

  it('profissional ocupado: o atendimento some; cancelado não ocupa; status desconhecido ocupa', () => {
    const appt = (status: string) => ({
      startsAt: at('2027-03-01', '09:00'),
      endsAt: at('2027-03-01', '10:00'),
      professionalId: PRO,
      serviceId: 'x',
      status: status as never,
    })
    expect(times(freeSlots(base(), ctxOf({ existing: [appt('scheduled')] })))[0]).toBe(10 * 60)
    expect(times(freeSlots(base(), ctxOf({ existing: [appt('cancelled')] })))[0]).toBe(9 * 60)
    expect(times(freeSlots(base(), ctxOf({ existing: [appt('algo_novo')] })))[0]).toBe(10 * 60)
  })

  it('aviso mínimo e passado: nada antes de agora + 2 h', () => {
    const r = freeSlots(base({ now: at('2027-03-01', '10:00') }), ctxOf())
    expect(times(r)[0]).toBe(12 * 60)
  })

  it('parte do dia', () => {
    const r = freeSlots(base({ partOfDay: 'afternoon' }), ctxOf())
    expect(Math.min(...times(r))).toBe(12 * 60)
    expect(Math.max(...times(r))).toBeLessThan(18 * 60)
  })

  it('teto: sobram contados e a lista espalha por dia (um por dia por rodada)', () => {
    const r = freeSlots(base({ days: 5, max: 5, fromDay: '2027-03-01' }), ctxOf())
    expect(r.slots).toHaveLength(5)
    const days = new Set(r.slots.map((s) => localParts(new Date(s.startsAt), TZ).day))
    expect(days.size).toBe(5)
    expect(r.sobraram).toBe(r.total - 5)
    expect(r.sobraram).toBeGreaterThan(0)
  })

  it('duas pessoas no mesmo horário: cada uma com o seu id', () => {
    const r = freeSlots(base({ professionalIds: [PRO, OTHER] }), ctxOf())
    expect(new Set(r.slots.map((s) => s.professionalId))).toEqual(new Set([PRO, OTHER]))
  })

  it('horário de verão de Lisboa: o dia da virada não oferece hora inexistente (01:30)', () => {
    const ctx = ctxOf({
      hours: [7, 1].map((weekday) => ({
        weekday,
        is_open: true,
        opens_at: '00:00',
        closes_at: '04:00',
      })),
    })
    // 2027-03-28 (domingo) é a virada: 01:00 -> 02:00
    const r = freeSlots(
      base({ fromDay: '2027-03-28', now: new Date('2027-03-20T00:00:00Z'), durationMin: 30 }),
      ctx,
    )
    expect(r.slots.length).toBeGreaterThan(0)
    for (const s of r.slots) {
      const p = localParts(new Date(s.startsAt), TZ)
      expect(p.day).toBe('2027-03-28')
      expect(p.minutes).not.toBe(90)
    }
  })

  it('São Paulo (sem horário de verão desde 2019) oferece a grade normal', () => {
    const r = freeSlots(base(), ctxOf({ tz: 'America/Sao_Paulo' }))
    expect(localParts(new Date(r.slots[0].startsAt), 'America/Sao_Paulo').minutes).toBe(9 * 60)
  })

  it('duração, janela, teto e fuso inválidos são recusados', () => {
    expect(() => freeSlots(base({ durationMin: 4 }), ctxOf())).toThrow(RangeError)
    expect(() => freeSlots(base({ durationMin: 1441 }), ctxOf())).toThrow(RangeError)
    expect(() => freeSlots(base({ durationMin: 30.5 }), ctxOf())).toThrow(RangeError)
    expect(() => freeSlots(base({ days: 63 }), ctxOf())).toThrow(RangeError)
    expect(() => freeSlots(base({ max: 51 }), ctxOf())).toThrow(RangeError)
    expect(() => freeSlots(base(), ctxOf({ tz: 'Marte/Olympus' }))).toThrow(RangeError)
  })

  it('propriedade: todo horário oferecido passa pela regra da tela, dentro da janela, sem sobrepor a mesma pessoa', () => {
    const ctx = ctxOf({
      blocks: [
        {
          startsAt: at('2027-03-02', '11:00'),
          endsAt: at('2027-03-02', '12:30'),
          professionalId: PRO,
        },
      ],
      existing: [
        {
          startsAt: at('2027-03-03', '09:30'),
          endsAt: at('2027-03-03', '10:15'),
          professionalId: PRO,
          serviceId: 'x',
          status: 'scheduled',
        },
      ],
      professionalHours: {
        [PRO]: [1, 2, 3, 4, 5].map((weekday) => ({
          weekday,
          opens_at: '08:30',
          closes_at: '16:00',
        })),
      },
    })
    for (const durationMin of [15, 30, 45, 60, 90]) {
      const r = freeSlots(base({ durationMin, days: 7, max: 50 }), ctx)
      for (const s of r.slots) {
        const startsAt = new Date(s.startsAt)
        expect(
          slotIssues(
            { startsAt, durationMin, professionalId: s.professionalId, serviceId: SVC },
            ctx,
          ),
        ).toEqual([])
        expect(startsAt.getTime()).toBeGreaterThanOrEqual(NOW.getTime())
      }
    }
  })
})
