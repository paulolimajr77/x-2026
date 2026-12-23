// createAppointment: avisos antes de gravar, a clínica ativa, a cobrança conferida no servidor e
// os erros do banco como texto de tela.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createAppointment,
  getChargeOptions,
  getRoomOccupancy,
} from '@/lib/agenda/schedule-actions'
import { INITIAL_APPOINTMENT_STATE } from '@/lib/agenda/schema'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'
const SALE = 'd0000000-0000-4000-8000-00000000000d'
const OWNER = 'e0000000-0000-4000-8000-00000000000e'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  filters: [] as { table: string; column: string; value: unknown }[],
  rpc: vi.fn(),
  denied: new Set<string>(),
}))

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
  checkPermission: async (key: string) => ({ allowed: !db.denied.has(key), scope: 'team' }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))
vi.mock('@/lib/supabase/server', () => {
  // Uma consulta encadeável: anota os filtros e devolve as linhas preparadas da tabela.
  const query = (table: string) => {
    const result = () => ({ data: db.rows[table] ?? [], error: null })
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) => resolve(result()),
      maybeSingle: async () => ({ data: (db.rows[table] ?? [])[0] ?? null, error: null }),
    }
    for (const name of [
      'select',
      'in',
      'gte',
      'gt',
      'lt',
      'limit',
      'order',
      'is',
      'neq',
      'range',
    ]) {
      chain[name] = () => chain
    }
    chain.eq = (column: string, value: unknown) => {
      db.filters.push({ table, column, value })
      return chain
    }
    return chain
  }
  const client = { rpc: db.rpc, from: query }
  return {
    getSessionUser: async () => ({ id: '00000000-0000-4000-8000-0000000000a1' }),
    createAuditedServerClient: async () => client,
    createSupabaseServerClient: async () => client,
  }
})

function form(extra: Record<string, string> = {}) {
  const data = new FormData()
  const values = {
    client_request_id: ID,
    patient_id: ID,
    service_id: ID,
    charge_kind: 'single',
    sale_id: '',
    price: '150',
    professional_id: ID,
    // Segunda-feira, dentro do expediente.
    date: '2027-03-15',
    time: '10:00',
    duration_min: '60',
    room_id: '',
    status: 'scheduled',
    notes: '',
    confirm_issues: '',
    ...extra,
  }
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}
const create = (data: FormData) => createAppointment(ORG, INITIAL_APPOINTMENT_STATE, data)
const rpcCalls = (name: string) => db.rpc.mock.calls.filter(([fn]) => fn === name)

let created: { data: unknown; error: null | { message: string; code?: string } }
let options: Row[]

beforeEach(() => {
  vi.clearAllMocks()
  db.filters = []
  db.denied = new Set()
  db.rows = {
    appointments: [],
    services: [{ duration_min: 60, is_group_class: false }],
    // Preço avulso de tabela de 150 €, lido pela função service_price_list (1.43; 1.32-I).
    service_price_list: [{ kind: 'single', service_id: ID, cents: 15000 }],
    business_hours: [1, 2, 3, 4, 5].map((weekday) => ({
      weekday,
      is_open: true,
      opens_at: '08:00',
      closes_at: '18:00',
    })),
    clinic_holidays: [],
  }
  created = { data: ID, error: null }
  options = []
  db.rpc.mockImplementation(async (name: string) => {
    if (name === 'service_price_list') return { data: db.rows.service_price_list, error: null }
    return name === 'charge_options' ? { data: options, error: null } : created
  })
})

describe('createAppointment', () => {
  it('sem avisos grava o pedido na clínica ativa, com o instante no fuso dela', async () => {
    const result = await create(form({ organization_id: ID }))
    expect(result).toMatchObject({ ok: true, issues: [] })
    expect(rpcCalls('create_appointment')[0][1]).toEqual({
      p_org: ORG,
      p_appointment: {
        client_request_id: ID,
        patient_id: ID,
        service_id: ID,
        room_id: null,
        professional_user_id: ID,
        starts_at: '2027-03-15T10:00:00.000Z',
        duration_min: 60,
        status: 'scheduled',
        status_reason_id: null,
        status_reason: null,
        charge_kind: 'single',
        price_cents: 15000,
        price_note: null,
        sale_id: null,
        sales_owner_user_id: '00000000-0000-4000-8000-0000000000a1',
        notes: null,
      },
    })
    for (const f of db.filters.filter((x) => x.column === 'organization_id')) {
      expect(f.value).toBe(ORG)
    }
  })

  describe('1.33 parte 2: o preço é o do serviço para qualquer profissional', () => {
    // Sobra da 1.10d: preço próprio de 70 € do profissional, que não vale mais.
    beforeEach(() => {
      db.rows.service_professionals = [{ user_id: ID, single_price_cents: 7000 }]
      db.denied = new Set(['agenda.price_override'])
    })

    it('grava os 150 € do serviço, sem pedir permissão de mudar preço', async () => {
      expect(await create(form())).toMatchObject({ ok: true })
      expect(rpcCalls('create_appointment')[0][1].p_appointment).toMatchObject({
        price_cents: 15000,
        price_note: null,
      })
    })

    it('quem não vê valores: sem preço enviado, o preço sai nulo (o banco põe o de tabela) e a tabela não é lida', async () => {
      db.denied = new Set(['agenda.price_override', 'finance.view', 'patients.finance_view'])
      expect(await create(form({ price: '' }))).toMatchObject({ ok: true })
      expect(rpcCalls('service_price_list')).toHaveLength(0)
      expect(rpcCalls('create_appointment')[0][1].p_appointment).toMatchObject({
        price_cents: null,
        price_note: null,
      })
    })

    it('o preço antigo do profissional agora é preço alterado: sem permissão não grava', async () => {
      expect(await create(form({ price: '70' }))).toMatchObject({ ok: false })
      expect(rpcCalls('create_appointment')).toHaveLength(0)
    })
  })

  it('com aviso e sem "Agendar mesmo assim" devolve os avisos e não grava', async () => {
    // Domingo: clínica fechada.
    const result = await create(form({ date: '2027-03-14' }))
    expect(result).toMatchObject({ ok: false, error: null, issues: ['clinic_closed'] })
    expect(rpcCalls('create_appointment')).toHaveLength(0)
  })

  it('com "Agendar mesmo assim" grava apesar dos avisos', async () => {
    // 10/06/2027: quinta, feriado em Portugal (só avisa).
    const result = await create(form({ date: '2027-06-10', confirm_issues: '1' }))
    expect(result.ok).toBe(true)
    expect(rpcCalls('create_appointment')).toHaveLength(1)
  })

  it('o que se recusa não passa nem "confirmado" (1.48)', async () => {
    const result = await create(form({ date: '2027-03-14', confirm_issues: '1' }))
    expect(result).toMatchObject({ ok: false, issues: ['clinic_closed'] })
    expect(rpcCalls('create_appointment')).toHaveLength(0)
  })

  it('pedido já gravado: responde sucesso sem avisos nem segunda gravação', async () => {
    db.rows.appointments = [{ id: ID }]
    const result = await create(form({ date: '2027-03-14' }))
    expect(result).toMatchObject({ ok: true, issues: [] })
    expect(rpcCalls('create_appointment')).toHaveLength(0)
  })

  it('hora que não existe no dia da troca de horário é recusada no campo', async () => {
    const result = await create(form({ date: '2027-03-28', time: '01:30' }))
    expect(result.fieldErrors).toEqual({ time: 'invalidLocalTime' })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('pacote: a venda é conferida no servidor e o responsável vem dela', async () => {
    options = [{ sale_id: SALE, kind: 'package', sales_owner_user_id: OWNER }]
    const result = await create(form({ charge_kind: 'package', sale_id: SALE, price: '' }))
    expect(result.ok).toBe(true)
    expect(rpcCalls('charge_options')[0][1]).toEqual({
      p_org: ORG,
      p_patient_id: ID,
      p_service_id: ID,
      p_day: '2027-03-15',
    })
    expect(rpcCalls('create_appointment')[0][1].p_appointment).toMatchObject({
      charge_kind: 'package',
      sale_id: SALE,
      price_cents: null,
      sales_owner_user_id: OWNER,
    })
  })

  it('pacote que já não cobre o dia não é gravado', async () => {
    const result = await create(form({ charge_kind: 'package', sale_id: SALE, price: '' }))
    expect(result).toMatchObject({ ok: false, error: 'saleUnavailable' })
    expect(rpcCalls('create_appointment')).toHaveLength(0)
  })

  it('cortesia sem "Marcar atendimento como cortesia" é recusada no campo e não chega ao banco', async () => {
    db.denied = new Set(['agenda.courtesy'])
    const result = await create(form({ charge_kind: 'courtesy', price: '' }))
    expect(result).toMatchObject({ ok: false, fieldErrors: { charge: 'courtesyNotAllowed' } })
    expect(rpcCalls('create_appointment')).toHaveLength(0)
    for (const messages of [ptBR, ptPT]) {
      expect(messages.agenda.schedule.errors).toHaveProperty('courtesyNotAllowed')
      expect(messages.agenda.errors).toHaveProperty('courtesyNotAllowed')
    }
  })

  it('cortesia com a permissão grava sem valor nem venda', async () => {
    const result = await create(form({ charge_kind: 'courtesy', price: '' }))
    expect(result.ok).toBe(true)
    expect(rpcCalls('create_appointment')[0][1].p_appointment).toMatchObject({
      charge_kind: 'courtesy',
      price_cents: null,
      sale_id: null,
    })
  })

  it('outra cobrança não depende da permissão da cortesia', async () => {
    db.denied = new Set(['agenda.courtesy'])
    expect((await create(form())).ok).toBe(true)
  })

  it.each([
    ['courtesy_not_allowed', '42501', 'courtesyNotAllowed'],
    ['room_full', '23514', 'roomFull'],
    ['sale_exhausted', '23514', 'saleExhausted'],
    ['sale_expired', '23514', 'saleExpired'],
    ['sale_out_of_period', '23514', 'saleOutOfPeriod'],
    ['sale_cancelled', '23514', 'saleCancelled'],
    ['invalid_professional', '23514', 'invalidProfessional'],
    ['status_via_record', '42501', 'statusViaRecord'],
    ['forbidden', '42501', 'forbidden'],
    ['violates foreign key constraint', '23503', 'invalidReference'],
    ['algo novo', 'XX000', 'generic'],
  ])('erro do banco %s vira texto', async (message, code, key) => {
    created = { data: null, error: { message, code } }
    const result = await create(form())
    expect(result).toMatchObject({ ok: false, error: key })
    for (const messages of [ptBR, ptPT]) {
      expect(messages.agenda.schedule.errors).toHaveProperty(key)
    }
  })
})

describe('leituras do painel', () => {
  it('getChargeOptions pergunta na clínica ativa e devolve no formato da sugestão', async () => {
    options = [
      {
        sale_id: SALE,
        kind: 'package',
        quantity: 5,
        remaining: 4,
        unscheduled: 3,
        valid_until: null,
        period_end: null,
        sold_on: '2027-01-02',
        sales_owner_user_id: null,
      },
    ]
    const result = await getChargeOptions(ORG, {
      patientId: ID,
      serviceId: ID,
      date: '2027-03-15',
    })
    expect(result).toEqual({
      ok: true,
      error: null,
      options: [
        {
          saleId: SALE,
          kind: 'package',
          quantity: 5,
          remaining: 4,
          unscheduled: 3,
          validUntil: null,
          periodEnd: null,
          soldOn: '2027-01-02',
          hasOwner: false,
        },
      ],
    })
  })

  it('getRoomOccupancy converte o horário pelo fuso da clínica', async () => {
    db.rpc.mockResolvedValue({ data: [{ room_id: ID, used: 1, capacity: 4 }], error: null })
    const result = await getRoomOccupancy(ORG, {
      date: '2027-07-12',
      time: '10:00',
      durationMin: 45,
    })
    expect(db.rpc).toHaveBeenCalledWith('room_occupancy', {
      p_org: ORG,
      p_starts: '2027-07-12T09:00:00.000Z',
      p_ends: '2027-07-12T09:45:00.000Z',
    })
    expect(result.rooms).toEqual([{ roomId: ID, used: 1, capacity: 4 }])
  })
})
