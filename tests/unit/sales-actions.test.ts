// cancelSale: o motivo é validado antes de chegar ao banco.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as sales from '@/lib/sales/actions'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const SALE = 'c0000000-0000-4000-8000-00000000000c'
const PACK = 'c0000000-0000-4000-8000-0000000000d1'

const spies = vi.hoisted(() => ({
  // Permissões negadas neste teste (o resto é permitido).
  denied: new Set<string>(),
  // Linhas extras por tabela (sobras de preço por profissional, 1.33 parte 2).
  extra: {} as Record<string, unknown[]>,
  rpc: vi.fn<
    (
      name: string,
      args: Record<string, unknown>,
    ) => Promise<{ data?: unknown; error: DbError | null }>
  >(async () => ({ error: null })),
}))
type DbError = { message: string; code?: string }
// Preços de tabela só saem pela função service_price_list (1.43): avulso de 150 € e pack de 650 €.
const priceList = {
  data: [
    { kind: 'single', service_id: SALE, cents: 15000 },
    { kind: 'pack', service_id: SALE, pack_id: PACK, cents: 65000 },
  ],
  error: null,
}
// Resposta do banco às demais funções (a lista de preços é sempre a de cima).
const answer = (name: string, reply: { data?: unknown; error: DbError | null }) =>
  name === 'service_price_list' ? priceList : reply
vi.mock('@/lib/tenancy/active-org', () => ({
  getActiveOrg: async () => ({
    id: 'b0000000-0000-4000-8000-00000000000b',
    country: 'PT',
    currency: 'EUR',
    locale: 'pt-PT',
    timezone: 'Europe/Lisbon',
  }),
}))
vi.mock('@/lib/auth/guards', () => ({
  checkPermission: async (key: string) => ({ allowed: !spies.denied.has(key) }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({
    rpc: spies.rpc,
    from: (table: string) => {
      const service = {
        id: 'c0000000-0000-4000-8000-00000000000c',
        package_discount_enabled: false,
        sells_package: true,
        sells_plan: false,
        plan_sessions_per_week: null,
      }
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({ data: table === 'services' ? service : null, error: null }),
        // 1.33: o serviço vende pacote por um pack ativo de 5 sessões (valor 650,00).
        then: (resolve: (value: unknown) => unknown) =>
          resolve({
            data:
              table === 'service_packs'
                ? [{ id: PACK, sessions: 5, active: true, sort: 0 }]
                : (spies.extra[table] ?? []),
            error: null,
          }),
      }
      chain.select = () => chain
      chain.eq = () => chain
      return chain
    },
  }),
  createSupabaseServerClient: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: vi.fn(), headers: vi.fn() }))

beforeEach(() => {
  spies.rpc.mockReset()
  spies.rpc.mockImplementation(async (name) => answer(name, { error: null }))
  spies.denied.clear()
  spies.extra = {}
})

describe('registerSale: sem preço por profissional (1.33 parte 2)', () => {
  it('grava o valor do pack do serviço, sem exigir profissional nem prender a venda', async () => {
    // Sobras da 1.10d no banco: avulso e pack próprios de um profissional.
    spies.extra = {
      service_professionals: [{ user_id: SALE, single_price_cents: 20000 }],
      service_pack_prices: [{ pack_id: PACK, user_id: SALE, total_cents: 90000 }],
    }
    const result = await sales.registerSale(ORG, {
      clientRequestId: 'c0000000-0000-4000-8000-0000000000ac',
      patientId: SALE,
      serviceId: SALE,
      kind: 'package',
      quantity: 5,
      packId: PACK,
      paymentMode: 'upfront',
    })
    expect(result).toMatchObject({ ok: true })
    const sent = spies.rpc.mock.lastCall?.[1] as { p_sale: Record<string, unknown> }
    expect(sent.p_sale).toMatchObject({ full_price_cents: 65000, total_cents: 65000 })
    expect(sent.p_sale.professional_user_id ?? null).toBeNull()
  })
})

describe('registerSale: 1ª parcela já paga (1.32-J1)', () => {
  const draft = {
    clientRequestId: 'c0000000-0000-4000-8000-0000000000ab',
    patientId: SALE,
    serviceId: SALE,
    kind: 'package',
    quantity: 5,
    paymentMode: 'upfront',
    firstPaid: true,
  }

  it('sem sales.first_paid recusa antes de gravar', async () => {
    spies.denied.add('sales.first_paid')
    expect(await sales.registerSale(ORG, draft)).toMatchObject({ ok: false, error: 'forbidden' })
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('sem a 1ª paga, a falta da permissão não atrapalha', async () => {
    spies.denied.add('sales.first_paid')
    const result = await sales.registerSale(ORG, { ...draft, firstPaid: false })
    expect(result.error).not.toBe('forbidden')
  })
})

describe('cancelSale: motivo', () => {
  it('aceita texto, apara e manda vazio como nulo', async () => {
    expect((await sales.cancelSale(ORG, SALE, '  Desistiu  ')).ok).toBe(true)
    expect(spies.rpc).toHaveBeenLastCalledWith('cancel_sale', {
      p_org: ORG,
      p_sale_id: SALE,
      p_reason: 'Desistiu',
    })
    await sales.cancelSale(ORG, SALE, '   ')
    expect(spies.rpc).toHaveBeenLastCalledWith('cancel_sale', {
      p_org: ORG,
      p_sale_id: SALE,
      p_reason: null,
    })
    await sales.cancelSale(ORG, SALE)
    expect(spies.rpc).toHaveBeenLastCalledWith('cancel_sale', {
      p_org: ORG,
      p_sale_id: SALE,
      p_reason: null,
    })
  })

  it('recusa motivo longo demais ou que não é texto, sem chamar o banco', async () => {
    for (const reason of ['x'.repeat(201), 42, { a: 1 }]) {
      expect(await sales.cancelSale(ORG, SALE, reason)).toMatchObject({
        ok: false,
        error: 'invalidValue',
      })
    }
    expect(spies.rpc).not.toHaveBeenCalled()
  })
})

describe('getSaleFutureAppointmentsCount: o que o cancelamento vai desmarcar', () => {
  it('pergunta ao banco com a clínica e a venda e devolve a contagem', async () => {
    spies.rpc.mockResolvedValueOnce({ data: 2, error: null })
    expect(await sales.getSaleFutureAppointmentsCount(ORG, SALE)).toEqual({
      ok: true,
      error: null,
      count: 2,
    })
    expect(spies.rpc).toHaveBeenLastCalledWith('sale_future_appointments_count', {
      p_org: ORG,
      p_sale_id: SALE,
    })
  })

  it('sem sales.cancel ou com venda inválida recusa sem chamar o banco', async () => {
    expect(await sales.getSaleFutureAppointmentsCount(ORG, 'nao-e-uuid')).toMatchObject({
      ok: false,
      count: 0,
    })
    spies.denied.add('sales.cancel')
    expect(await sales.getSaleFutureAppointmentsCount(ORG, SALE)).toMatchObject({
      ok: false,
      error: 'forbidden',
      count: 0,
    })
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('erro do banco: contagem zero, sem quebrar a janela', async () => {
    spies.rpc.mockResolvedValueOnce({ data: null, error: { message: 'forbidden', code: '42501' } })
    expect(await sales.getSaleFutureAppointmentsCount(ORG, SALE)).toMatchObject({
      ok: false,
      error: 'forbidden',
      count: 0,
    })
  })
})

describe('registerSale: "Agendar agora" sem atendimentos', () => {
  it('recusa antes de ler ou gravar qualquer coisa', async () => {
    const draft = {
      clientRequestId: 'c0000000-0000-4000-8000-0000000000aa',
      patientId: SALE,
      serviceId: SALE,
      kind: 'package',
      quantity: 5,
      paymentMode: 'upfront',
      scheduleNow: true,
      appointments: [],
    }
    expect(await sales.registerSale(ORG, draft)).toMatchObject({ ok: false, error: 'invalidValue' })
    expect(await sales.registerSale(ORG, { ...draft, appointments: undefined })).toMatchObject({
      ok: false,
      error: 'invalidValue',
    })
    expect(spies.rpc).not.toHaveBeenCalled()
  })
})

describe('registerSale: vender um pacote a partir de um atendimento', () => {
  const draft = {
    clientRequestId: 'c0000000-0000-4000-8000-0000000000aa',
    patientId: SALE,
    serviceId: SALE,
    kind: 'package',
    quantity: 5,
    packId: PACK,
    paymentMode: 'upfront',
    firstDue: '2027-03-01',
  }
  const LINK = 'c0000000-0000-4000-8000-0000000000bb'
  const SEEN = '2027-03-01T10:00:00.000001+00:00'
  const linked = { ...draft, linkAppointmentId: LINK, linkSeenUpdatedAt: SEEN }

  it('manda o atendimento ao banco; sem ele o pedido é o de sempre', async () => {
    await sales.registerSale(ORG, linked)
    expect(spies.rpc.mock.lastCall?.[0]).toBe('register_sale')
    expect(spies.rpc.mock.lastCall?.[1]).toMatchObject({
      p_org: ORG,
      p_link_appointment_id: LINK,
      p_link_seen_updated_at: SEEN,
    })
    await sales.registerSale(ORG, draft)
    expect(spies.rpc.mock.lastCall?.[1]).not.toHaveProperty('p_link_appointment_id')
  })

  it('sem o instante que a tela viu o atendimento não se vende por cima dele', async () => {
    spies.rpc.mockClear()
    expect(await sales.registerSale(ORG, { ...draft, linkAppointmentId: LINK })).toMatchObject({
      ok: false,
      error: 'invalidValue',
    })
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['charge_already_paid', 'chargeAlreadyPaid'],
    ['appointment_cancelled', 'appointmentCancelled'],
    ['appointment_not_found', 'appointmentNotFound'],
    ['appointment_changed', 'appointmentChanged'],
  ])('erro do banco %s vira texto', async (message, key) => {
    spies.rpc.mockImplementation(async (name) =>
      answer(name, { error: { message, code: '23514' } }),
    )
    expect(await sales.registerSale(ORG, linked)).toMatchObject({
      ok: false,
      error: key,
    })
    for (const messages of [ptBR, ptPT]) expect(messages.sales.errors).toHaveProperty(key)
  })
})

describe('registerSale: pack pronto (1.10c)', () => {
  it('pack que o banco não tem para o serviço é recusado sem gravar', async () => {
    spies.rpc.mockClear()
    const result = await sales.registerSale(ORG, {
      clientRequestId: 'c0000000-0000-4000-8000-0000000000aa',
      patientId: SALE,
      serviceId: SALE,
      kind: 'package',
      quantity: 5,
      packId: 'c0000000-0000-4000-8000-0000000000dd',
      paymentMode: 'upfront',
    })
    expect(result).toMatchObject({ ok: false, error: 'packMismatch' })
    expect(spies.rpc.mock.calls.map(([name]) => name)).not.toContain('register_sale')
  })
})
