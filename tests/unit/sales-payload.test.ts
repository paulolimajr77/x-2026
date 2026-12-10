import { describe, expect, it } from 'vitest'
import { buildSalePayload, salePayloadToRpc, type NewSaleInput } from '@/lib/sales/payload'

const REQ = 'c0000000-0000-4000-8000-0000000000c1'
const PAT = 'a0000000-0000-4000-8000-0000000000a1'
const SRV = 'e0000000-0000-4000-8000-0000000000e1'
const PRO = 'f0000000-0000-4000-8000-0000000000f1'
const ctx = {
  service: {
    id: SRV,
    singlePriceCents: 15000,
    packageDiscountEnabled: true,
    sellsPackage: true,
    sellsPlan: true,
    planSessionsPerWeek: 2,
  },
  tiers: [],
  // 1.33: pacote só se vende por pack cadastrado (valor cheio = valor do pack).
  packs: [{ id: 'p5', sessions: 5, totalCents: 65000, active: true, sort: 0 }],
  terms: [
    { months: 1, monthlyPriceCents: 40000 },
    { months: 3, monthlyPriceCents: 38000 },
  ],
  tz: 'Europe/Lisbon',
  today: '2026-12-01',
}
const pack = (extra: Partial<NewSaleInput> = {}): NewSaleInput => ({
  clientRequestId: REQ,
  patientId: PAT,
  serviceId: SRV,
  kind: 'package',
  quantity: 5,
  packId: 'p5',
  paymentMode: 'installments',
  installmentCount: 3,
  ...extra,
})

describe('buildSalePayload: pacote', () => {
  it('pacote de 5 em 3 parcelas mensais: total do pack e o centavo na última', () => {
    const { sale, installments, appointments } = buildSalePayload(pack(), ctx)
    expect(sale).toMatchObject({
      kind: 'package',
      quantity: 5,
      fullPriceCents: 65000,
      discountCents: 0,
      totalCents: 65000,
      unitPriceCents: 13000,
      paymentMode: 'installments',
      planMonths: null,
      periodStart: null,
      periodEnd: null,
      validUntil: null,
      firstPaid: false,
    })
    expect(installments).toEqual([
      { amountCents: 21666, dueDate: '2026-12-01' },
      { amountCents: 21666, dueDate: '2027-01-01' },
      { amountCents: 21668, dueDate: '2027-02-01' },
    ])
    expect(appointments).toEqual([])
  })

  it('o primeiro vencimento escolhido manda; cada parcela pode ser editada', () => {
    const { installments } = buildSalePayload(pack({ firstDue: '2026-12-31' }), ctx)
    expect(installments.map((i) => i.dueDate)).toEqual(['2026-12-31', '2027-01-31', '2027-02-28'])

    const edited = buildSalePayload(
      pack({
        installments: [
          { amountCents: 30000, dueDate: '2026-12-05' },
          { amountCents: 35000, dueDate: '2027-01-20' },
        ],
      }),
      ctx,
    )
    expect(edited.installments).toHaveLength(2)
  })

  it('parcelas editadas que não somam o total: installments_mismatch', () => {
    expect(() =>
      buildSalePayload(
        pack({
          installments: [
            { amountCents: 30000, dueDate: '2026-12-05' },
            { amountCents: 30000, dueDate: '2027-01-20' },
          ],
        }),
        ctx,
      ),
    ).toThrow('installments_mismatch')
  })

  it('à vista: uma parcela com o total, vencendo hoje', () => {
    const { installments } = buildSalePayload(pack({ paymentMode: 'upfront' }), ctx)
    expect(installments).toEqual([{ amountCents: 65000, dueDate: '2026-12-01' }])
  })

  it('por atendimento: sem parcelas, e o valor de cada atendimento é o do pack dividido', () => {
    const { sale, installments } = buildSalePayload(pack({ paymentMode: 'per_session' }), ctx)
    expect(installments).toEqual([])
    expect(sale.unitPriceCents).toBe(13000)
    expect(sale.paymentMode).toBe('per_session')
  })

  it('pacote sem pack: pack_required; desconto em pacote: discount_not_allowed', () => {
    expect(() => buildSalePayload(pack({ packId: null }), ctx)).toThrow('pack_required')
    expect(() => buildSalePayload(pack({ discountCents: 1 }), ctx)).toThrow('discount_not_allowed')
    expect(() => buildSalePayload(pack({ discountCents: 15000 }), ctx)).toThrow(
      'discount_not_allowed',
    )
  })

  it('quantidade fora de 1 a 999, serviço que não vende pacote e parcelas demais: recusa', () => {
    expect(() => buildSalePayload(pack({ quantity: 0 }), ctx)).toThrow('invalid_quantity')
    expect(() => buildSalePayload(pack({ quantity: 1000 }), ctx)).toThrow('invalid_quantity')
    expect(() =>
      buildSalePayload(pack(), { ...ctx, service: { ...ctx.service, sellsPackage: false } }),
    ).toThrow('service_not_sold')
    expect(() => buildSalePayload(pack({ installmentCount: 61 }), ctx)).toThrow(
      'installments_mismatch',
    )
  })

  it('validade, responsável, forma de pagamento e "já recebi" seguem para a venda', () => {
    const { sale } = buildSalePayload(
      pack({
        validUntil: '2027-06-30',
        salesOwnerUserId: PRO,
        paymentMethod: 'mbway',
        firstPaid: true,
      }),
      ctx,
    )
    expect(sale).toMatchObject({
      validUntil: '2027-06-30',
      salesOwnerUserId: PRO,
      paymentMethod: 'mbway',
      firstPaid: true,
    })
  })

  it('agendar agora: gera os atendimentos pelas regras semanais, a partir de hoje', () => {
    const { appointments } = buildSalePayload(
      pack({
        schedule: [{ weekday: 1, time: '09:00', professionalId: PRO }],
      }),
      ctx,
    )
    expect(appointments.map((a) => a.startsAt)).toEqual([
      '2026-12-07T09:00:00.000Z',
      '2026-12-14T09:00:00.000Z',
      '2026-12-21T09:00:00.000Z',
      '2026-12-28T09:00:00.000Z',
      '2027-01-04T09:00:00.000Z',
    ])
    expect(appointments[0]).toEqual({
      startsAt: '2026-12-07T09:00:00.000Z',
      professionalId: PRO,
      roomId: null,
    })
  })

  it('lista de atendimentos editada à mão vale mais que as regras; mais que a quantidade: recusa', () => {
    const one = [{ startsAt: new Date('2027-02-01T10:00:00Z'), professionalId: PRO }]
    expect(buildSalePayload(pack({ appointments: one }), ctx).appointments).toEqual([
      { startsAt: '2027-02-01T10:00:00.000Z', professionalId: PRO, roomId: null },
    ])
    const six = Array.from({ length: 6 }, (_, i) => ({
      startsAt: new Date(Date.UTC(2027, 1, 1 + i, 10)),
      professionalId: PRO,
    }))
    expect(() => buildSalePayload(pack({ appointments: six }), ctx)).toThrow(
      'appointments_exceed_quantity',
    )
  })
})

describe('buildSalePayload: plano', () => {
  const plan = (extra: Partial<NewSaleInput> = {}): NewSaleInput => ({
    clientRequestId: REQ,
    patientId: PAT,
    serviceId: SRV,
    kind: 'plan',
    planMonths: 3,
    paymentMode: 'upfront',
    ...extra,
  })

  it('vigência de 3 meses: mensalidade da vigência x meses, período e sessões do período', () => {
    const { sale, installments } = buildSalePayload(plan(), ctx)
    expect(sale).toMatchObject({
      kind: 'plan',
      planMonths: 3,
      periodStart: '2026-12-01',
      periodEnd: '2027-02-28',
      validUntil: null,
      // 90 dias = 12 semanas completas, 2 por semana (sem dia escolhido, semanas completas).
      quantity: 24,
      fullPriceCents: 120000,
      discountCents: 6000,
      totalCents: 114000,
      unitPriceCents: 4750,
    })
    expect(installments).toEqual([{ amountCents: 114000, dueDate: '2026-12-01' }])
  })

  it('início escolhido; parcelado em 3 mensais', () => {
    const { sale, installments } = buildSalePayload(
      plan({
        startDate: '2027-01-10',
        firstDue: '2027-01-10',
        paymentMode: 'installments',
        installmentCount: 3,
      }),
      ctx,
    )
    expect(sale.periodStart).toBe('2027-01-10')
    expect(sale.periodEnd).toBe('2027-04-09')
    expect(installments.map((i) => i.amountCents)).toEqual([38000, 38000, 38000])
    expect(installments.map((i) => i.dueDate)).toEqual(['2027-01-10', '2027-02-10', '2027-03-10'])
  })

  it('por atendimento só vale para pacote; vigência que o serviço não oferece é recusada', () => {
    expect(() => buildSalePayload(plan({ paymentMode: 'per_session' }), ctx)).toThrow(
      'per_session_only_package',
    )
    expect(() => buildSalePayload(plan({ planMonths: 6 }), ctx)).toThrow('term_not_offered')
    expect(() =>
      buildSalePayload(plan(), { ...ctx, service: { ...ctx.service, sellsPlan: false } }),
    ).toThrow('service_not_sold')
  })

  it('agendar agora no plano: só atendimentos dentro do período', () => {
    const { appointments } = buildSalePayload(
      plan({
        planMonths: 1,
        schedule: [
          { weekday: 1, time: '09:00', professionalId: PRO },
          { weekday: 4, time: '09:00', professionalId: PRO },
        ],
      }),
      ctx,
    )
    // 01/12 a 31/12 de 2026: 4 segundas (7, 14, 21, 28) e 5 quintas (3, 10, 17, 24, 31).
    expect(appointments).toHaveLength(9)
    expect(appointments.at(-1)?.startsAt).toBe('2026-12-31T09:00:00.000Z')
  })
})

describe('buildSalePayload: plano fechado (1.42)', () => {
  const plan = (extra: Partial<NewSaleInput> = {}): NewSaleInput => ({
    clientRequestId: REQ,
    patientId: PAT,
    serviceId: SRV,
    kind: 'plan',
    planMonths: 1,
    startDate: '2026-12-01',
    paymentMode: 'upfront',
    ...extra,
  })
  const mondayThursday = [
    { weekday: 1, time: '09:00', professionalId: PRO },
    { weekday: 4, time: '09:00', professionalId: PRO },
  ]

  it('com os horários escolhidos, as sessões são os dias que caem no período', () => {
    const { sale, appointments } = buildSalePayload(plan({ schedule: mondayThursday }), ctx)
    // 4 segundas e 5 quintas em dezembro de 2026.
    expect(sale.quantity).toBe(9)
    expect(appointments).toHaveLength(9)
  })

  it('sem horário, vezes por semana x semanas completas', () => {
    expect(buildSalePayload(plan(), ctx).sale.quantity).toBe(8)
  })

  it('desconto à mão no plano é recusado (como no pacote); o padrão da duração continua', () => {
    expect(() => buildSalePayload(plan({ planMonths: 3, discountCents: 1 }), ctx)).toThrow(
      'discount_not_allowed',
    )
    expect(() => buildSalePayload(plan({ planMonths: 3, discountCents: 60000 }), ctx)).toThrow(
      'discount_not_allowed',
    )
    const { sale } = buildSalePayload(plan({ planMonths: 3, discountCents: 6000 }), ctx)
    expect(sale).toMatchObject({ discountCents: 6000, totalCents: 114000 })
  })

  it('mais horários fixos do que as vezes por semana do serviço: plan_rules_exceed', () => {
    const three = [...mondayThursday, { weekday: 5, time: '09:00', professionalId: PRO }]
    expect(() => buildSalePayload(plan({ schedule: three }), ctx)).toThrow('plan_rules_exceed')
  })
})

describe('salePayloadToRpc', () => {
  it('converte para os nomes do banco', () => {
    const built = buildSalePayload(
      pack({ firstPaid: true, schedule: [{ weekday: 1, time: '09:00', professionalId: PRO }] }),
      ctx,
    )
    const rpc = salePayloadToRpc(built)
    expect(rpc.sale).toMatchObject({
      client_request_id: REQ,
      patient_id: PAT,
      service_id: SRV,
      kind: 'package',
      quantity: 5,
      full_price_cents: 65000,
      discount_cents: 0,
      total_cents: 65000,
      unit_price_cents: 13000,
      payment_mode: 'installments',
      first_paid: true,
    })
    expect(rpc.installments[0]).toEqual({ amount_cents: 21666, due_date: '2026-12-01' })
    expect(rpc.appointments[0]).toEqual({
      starts_at: '2026-12-07T09:00:00.000Z',
      professional_user_id: PRO,
      room_id: null,
    })
  })
})

describe('buildSalePayload: sem preço por profissional (1.33 parte 2)', () => {
  const ANA = 'f0000000-0000-4000-8000-0000000000a2'
  const RUI = 'f0000000-0000-4000-8000-0000000000a3'
  // Sobras da 1.10d (preço próprio do Rui) que não podem mais mudar a venda. Vão em variáveis, não
  // em literais, para o teste valer com ou sem os campos antigos nos tipos.
  const stale = {
    ...ctx,
    packs: [{ id: 'p5', sessions: 5, totalCents: 60000, active: true, sort: 0 }],
    professionalRows: {
      professionals: [
        { userId: ANA, singlePriceCents: null },
        { userId: RUI, singlePriceCents: 20000 },
      ],
      packPrices: [{ packId: 'p5', userId: RUI, totalCents: 90000 }],
    },
  }
  const sentBy = (professionalId: string | null) => ({ ...pack(), professionalId })
  const rpcSale = (input: NewSaleInput): Record<string, unknown> =>
    salePayloadToRpc(buildSalePayload(input, stale)).sale

  it.each([
    ['sem profissional', null],
    ['com a Ana', ANA],
    ['com o Rui', RUI],
  ])('%s: vale o pack do serviço e a venda não fica presa a ninguém', (_name, who) => {
    const sale = rpcSale(sentBy(who))
    expect(sale).toMatchObject({
      full_price_cents: 60000,
      discount_cents: 0,
      total_cents: 60000,
      unit_price_cents: 12000,
    })
    expect(sale.professional_user_id ?? null).toBeNull()
  })

  it('plano nunca prende', () => {
    const plan: NewSaleInput = {
      ...sentBy(RUI),
      kind: 'plan',
      planMonths: 1,
      paymentMode: 'upfront',
    }
    expect(rpcSale(plan).professional_user_id ?? null).toBeNull()
  })
})
