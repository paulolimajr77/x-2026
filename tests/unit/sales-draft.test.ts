import { describe, expect, it } from 'vitest'
import {
  clampQuantity,
  generateSlots,
  previewSale,
  submitBlock,
  slotToAppointment,
  type SaleServiceOption,
} from '@/lib/sales/draft'

const TZ = 'Europe/Lisbon'
const PRO = '19e19000-0000-4000-8000-000000000002'
const service: SaleServiceOption = {
  id: '19e19000-0000-4000-8000-0000000000e1',
  name: 'Fisioterapia',
  durationMin: 60,
  isGroupClass: false,
  singlePriceCents: 15000,
  packageDiscountEnabled: true,
  sellsPackage: true,
  sellsPlan: false,
  planSessionsPerWeek: null,
  tiers: [],
  terms: [],
  // 1.33: pacote só por pack cadastrado.
  packs: [{ id: 'p5', sessions: 5, totalCents: 65000, active: true, sort: 0 }],
  professionalRows: { professionals: [] },
}
const ctx = {
  service,
  tiers: service.tiers,
  terms: service.terms,
  packs: service.packs,
  tz: TZ,
  today: '2027-03-01',
}

describe('clampQuantity', () => {
  it('fica entre 1 e 999 e ignora o que não é número', () => {
    expect(clampQuantity(0)).toBe(1)
    expect(clampQuantity(1000)).toBe(999)
    expect(clampQuantity(7.9)).toBe(7)
    expect(clampQuantity(Number.NaN)).toBe(1)
  })
})

describe('generateSlots', () => {
  const monday = { weekday: 1, time: '09:00', professionalId: PRO, roomId: '' }

  it('gera as segundas às 09:00 a partir do dia de início', () => {
    const slots = generateSlots([monday], '2027-03-01', 3, TZ, null)
    expect(slots.map((s) => s.day)).toEqual(['2027-03-01', '2027-03-08', '2027-03-15'])
    expect(new Set(slots.map((s) => s.time))).toEqual(new Set(['09:00']))
  })

  it('na virada para o horário de verão a hora do relógio continua a mesma', () => {
    // 28/03/2027 é o dia da troca em Lisboa: segunda 29/03 já é verão.
    const slots = generateSlots([monday], '2027-03-22', 2, TZ, null)
    expect(slots.map((s) => s.day)).toEqual(['2027-03-22', '2027-03-29'])
    expect(slots.map((s) => s.time)).toEqual(['09:00', '09:00'])
  })

  it('no plano corta o que passa do fim do período', () => {
    const slots = generateSlots([monday], '2027-03-01', 5, TZ, '2027-03-14')
    expect(slots.map((s) => s.day)).toEqual(['2027-03-01', '2027-03-08'])
  })

  it('regra sem profissional ou com hora incompleta não gera nada', () => {
    expect(generateSlots([{ ...monday, professionalId: '' }], '2027-03-01', 3, TZ, null)).toEqual(
      [],
    )
    expect(generateSlots([{ ...monday, time: '9:' }], '2027-03-01', 3, TZ, null)).toEqual([])
  })

  it('no plano o dia fechado fica de fora e a sessão fica para marcar depois', () => {
    // Segundas de 01/03 a 28/03/2027 (1, 8, 15, 22); a segunda 15 é feriado.
    const closed = new Set(['2027-03-15'])
    const slots = generateSlots([monday], '2027-03-01', 4, TZ, '2027-03-28', closed)
    expect(slots.map((s) => s.day)).toEqual(['2027-03-01', '2027-03-08', '2027-03-22'])
  })

  it('no pacote o dia fechado passa para a mesma hora da semana seguinte, e as N sessões são marcadas', () => {
    const closed = new Set(['2027-03-15'])
    const slots = generateSlots([monday], '2027-03-01', 4, TZ, null, closed)
    expect(slots.map((s) => s.day)).toEqual([
      '2027-03-01',
      '2027-03-08',
      '2027-03-22',
      '2027-03-29',
    ])
  })

  it('no pacote duas semanas fechadas seguidas empurram duas semanas', () => {
    const closed = new Set(['2027-03-08', '2027-03-15'])
    const slots = generateSlots([monday], '2027-03-01', 3, TZ, null, closed)
    expect(slots.map((s) => s.day)).toEqual(['2027-03-01', '2027-03-22', '2027-03-29'])
  })

  it('guarda a sala escolhida', () => {
    const room = '19e19000-0000-4000-8000-0000000000f1'
    const [slot] = generateSlots([{ ...monday, roomId: room }], '2027-03-01', 1, TZ, null)
    expect(slot.roomId).toBe(room)
  })
})

describe('slotToAppointment', () => {
  it('converte dia e hora do relógio da clínica em instante', () => {
    const appt = slotToAppointment(
      { day: '2027-03-01', time: '09:00', professionalId: PRO, roomId: '' },
      TZ,
    )
    expect(appt?.startsAt.toISOString()).toBe('2027-03-01T09:00:00.000Z')
    expect(appt?.roomId).toBeNull()
  })

  it('devolve nulo com dia, hora ou profissional incompletos', () => {
    expect(slotToAppointment({ day: '', time: '09:00', professionalId: PRO, roomId: '' }, TZ)).toBe(
      null,
    )
    expect(
      slotToAppointment({ day: '2027-03-01', time: '', professionalId: PRO, roomId: '' }, TZ),
    ).toBe(null)
    expect(
      slotToAppointment({ day: '2027-03-01', time: '09:00', professionalId: '', roomId: '' }, TZ),
    ).toBe(null)
  })
})

describe('previewSale', () => {
  const base = {
    clientRequestId: '19e19000-0000-4000-8000-0000000000aa',
    patientId: '19e19000-0000-4000-8000-0000000000f1',
    serviceId: service.id,
    kind: 'package' as const,
    quantity: 5,
    packId: 'p5',
    paymentMode: 'installments' as const,
    installmentCount: 3,
  }

  it('calcula o total e as parcelas como o servidor', () => {
    const result = previewSale(base, ctx)
    if (!result.ok) throw new Error(result.code)
    expect(result.payload.sale.totalCents).toBe(65000)
    expect(result.payload.installments.map((i) => i.amountCents)).toEqual([21666, 21666, 21668])
  })

  it('devolve o código do erro em vez de lançar', () => {
    expect(previewSale({ ...base, discountCents: 80000 }, ctx)).toEqual({
      ok: false,
      code: 'discount_not_allowed',
    })
    expect(previewSale({ ...base, packId: null }, ctx)).toEqual({
      ok: false,
      code: 'pack_required',
    })
    expect(previewSale({ ...base, quantity: 0 }, ctx)).toEqual({
      ok: false,
      code: 'invalid_quantity',
    })
  })
})

describe('submitBlock', () => {
  const ok = { scheduleNow: false, slots: [] as unknown[] }

  it('"Agendar agora" sem nenhum atendimento gerado impede o envio', () => {
    expect(submitBlock({ ...ok, scheduleNow: true, slots: [] })).toBe('pick_professional')
  })

  it('atendimento incompleto impede; lista completa e "Agendar depois" passam', () => {
    expect(submitBlock({ ...ok, scheduleNow: true, slots: [{}, null] })).toBe('pick_professional')
    expect(submitBlock({ ...ok, scheduleNow: true, slots: [{}] })).toBeNull()
    expect(submitBlock(ok)).toBeNull()
  })
})
