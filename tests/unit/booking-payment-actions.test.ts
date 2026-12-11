// 1.35 (regra e ações, sem tela): o que o servidor manda ao banco em "Receber agora" e "Marcar sem
// pagamento", a expiração antes de marcar, "Confirmar sem pagamento" e o cartão da regra.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { groupSummary } from '@/lib/agenda/groups'
import { monthDayCounts } from '@/lib/agenda/badges'
import { confirmWithoutPayment, setAppointmentStatus } from '@/lib/agenda/panel-actions'
import { createAppointment } from '@/lib/agenda/schedule-actions'
import { INITIAL_APPOINTMENT_STATE } from '@/lib/agenda/schema'
import { setBookingPayment } from '@/lib/clinic/hours-actions'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'
const SEEN = '2027-03-01T09:00:00.123456+00:00'

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  denied: new Set<string>(),
  updates: [] as { values: unknown; filters: [string, unknown][]; rows: unknown[] }[],
  updateRows: [{ id: 'x' }] as unknown[],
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
  const from = (table: string) => {
    const update = {
      values: undefined as unknown,
      filters: [] as [string, unknown][],
      rows: [] as unknown[],
    }
    const chain: Record<string, unknown> = {
      then: (resolve: (v: unknown) => unknown) =>
        resolve({
          data: table === 'services' ? [{ duration_min: 60 }] : [],
          error: null,
        }),
      maybeSingle: async () => ({
        data: table === 'services' ? {} : null,
        error: null,
      }),
      update: (values: unknown) => {
        update.values = values
        db.updates.push(update)
        return chain
      },
      select: () => {
        update.rows = db.updateRows
        return chain
      },
    }
    for (const name of ['in', 'gte', 'gt', 'lt', 'limit', 'order', 'is', 'neq', 'range'])
      chain[name] = () => chain
    chain.eq = (column: string, value: unknown) => {
      update.filters.push([column, value])
      return chain
    }
    // O resultado do update é a lista de linhas escolhida pelo teste.
    chain.then = (resolve: (v: unknown) => unknown) =>
      resolve(update.values ? { data: db.updateRows, error: null } : { data: [], error: null })
    return chain
  }
  const client = { rpc: db.rpc, from }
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
    date: '2027-03-15',
    time: '10:00',
    duration_min: '60',
    room_id: '',
    status: 'scheduled',
    notes: '',
    confirm_issues: '1',
    ...extra,
  }
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}
const create = (extra: Record<string, string> = {}) =>
  createAppointment(ORG, INITIAL_APPOINTMENT_STATE, form(extra))
// Preço de tabela de 150 € pela função service_price_list (1.43); o resto responde o id.
const priceList = { data: [{ kind: 'single', service_id: ID, cents: 15000 }], error: null }
const calls = (name: string) => db.rpc.mock.calls.filter(([fn]) => fn === name)

beforeEach(() => {
  vi.clearAllMocks()
  db.denied = new Set()
  db.updates = []
  db.updateRows = [{ id: 'x' }]
  db.rpc.mockImplementation(async (fn: string) =>
    fn === 'service_price_list' ? priceList : { data: ID, error: null },
  )
})

describe('createAppointment com a regra de pagamento', () => {
  it('sem os campos novos o JSON é o de sempre e a situação vem da tela só como pedido', async () => {
    expect(await create()).toMatchObject({ ok: true })
    const sent = calls('create_appointment')[0][1].p_appointment
    expect(sent).not.toHaveProperty('paid_now_method')
    expect(sent).not.toHaveProperty('without_payment_note')
    expect(sent.status).toBe('scheduled')
  })

  it('a situação "Aguardando pagamento" não vem da tela', async () => {
    expect(await create({ status: 'pending_payment' })).toMatchObject({ ok: false })
    expect(calls('create_appointment')).toHaveLength(0)
  })

  it('"Receber agora" manda a forma de pagamento no JSON', async () => {
    await create({ paid_now_method: 'mbway' })
    expect(calls('create_appointment')[0][1].p_appointment.paid_now_method).toBe('mbway')
  })

  it('libera as pré-marcações vencidas antes de marcar', async () => {
    await create()
    const names = db.rpc.mock.calls.map(([fn]) => fn)
    expect(calls('expire_payment_holds_for')[0][1]).toEqual({ p_org: ORG })
    expect(names.indexOf('expire_payment_holds_for')).toBeLessThan(
      names.indexOf('create_appointment'),
    )
  })

  it('"Marcar sem pagamento" com a permissão manda a justificativa', async () => {
    await create({ without_payment_note: 'Paga na recepção' })
    expect(calls('create_appointment')[0][1].p_appointment.without_payment_note).toBe(
      'Paga na recepção',
    )
  })

  it('sem a permissão a exceção é recusada antes do banco', async () => {
    db.denied = new Set(['agenda.book_without_payment'])
    const result = await create({ without_payment_note: 'Paga na recepção' })
    expect(result.fieldErrors.without_payment_note).toBe('bookWithoutPaymentNotAllowed')
    expect(calls('create_appointment')).toHaveLength(0)
  })

  it('justificativa curta e receber agora junto com a exceção são recusados', async () => {
    expect((await create({ without_payment_note: 'abc' })).fieldErrors.without_payment_note).toBe(
      'invalidPaymentNote',
    )
    const both = await create({ without_payment_note: 'Paga na recepção', paid_now_method: 'cash' })
    expect(both.fieldErrors.without_payment_note).toBe('paymentChoiceConflict')
    expect(calls('create_appointment')).toHaveLength(0)
  })

  it.each([
    ['payment_required', '23514', 'paymentRequired'],
    ['payment_pending', '23514', 'paymentPending'],
    ['not_allowed', '42501', 'bookWithoutPaymentNotAllowed'],
    ['payment_not_received', '42501', 'paymentNotReceived'],
    ['invalid_payment_method', '22023', 'invalidPaymentMethod'],
  ])('erro %s do banco vira a chave %s', async (message, code, key) => {
    db.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'service_price_list') return priceList
      return fn === 'create_appointment'
        ? { data: null, error: { message, code } }
        : { data: 1, error: null }
    })
    expect((await create()).error).toBe(key)
  })
})

describe('setAppointmentStatus', () => {
  it('a tela não pede Aguardando pagamento', async () => {
    expect((await setAppointmentStatus(ORG, ID, 'pending_payment')).error).toBe('invalidValue')
    expect(calls('set_appointment_status')).toHaveLength(0)
  })
})

describe('confirmWithoutPayment', () => {
  const confirm = (note = 'Paga na recepção', seen = SEEN) =>
    confirmWithoutPayment(ORG, ID, seen, note)

  it('só sai de Aguardando pagamento, na versão que a tela viu, com a justificativa', async () => {
    expect(await confirm()).toEqual({ ok: true, error: null })
    expect(db.updates[0].values).toEqual({
      status: 'scheduled',
      booked_without_payment_note: 'Paga na recepção',
    })
    expect(db.updates[0].filters).toEqual(
      expect.arrayContaining([
        ['organization_id', ORG],
        ['status', 'pending_payment'],
        ['updated_at', SEEN],
      ]),
    )
  })

  it('sem a permissão da exceção não grava', async () => {
    db.denied = new Set(['agenda.book_without_payment'])
    expect((await confirm()).error).toBe('bookWithoutPaymentNotAllowed')
    expect(db.updates).toHaveLength(0)
  })

  it('justificativa fora de 5 a 200 e versão inválida são recusadas', async () => {
    expect((await confirm('abc')).error).toBe('invalidPaymentNote')
    expect((await confirm('x'.repeat(201))).error).toBe('invalidPaymentNote')
    expect((await confirm('Paga na recepção', 'ontem')).error).toBe('appointmentChanged')
    expect(db.updates).toHaveLength(0)
  })

  it('nenhuma linha mudou (já confirmada ou outra versão): appointmentChanged', async () => {
    db.updateRows = []
    expect((await confirm()).error).toBe('appointmentChanged')
  })
})

describe('setBookingPayment (cartão da regra)', () => {
  const save = (input: Parameters<typeof setBookingPayment>[1]) => setBookingPayment(ORG, input)

  it('Sinal grava a porcentagem; os outros modos mandam null', async () => {
    await save({ mode: 'deposit', percent: 30, holdMinutes: 120, forfeit: 'deposit' })
    expect(calls('set_booking_payment')[0][1]).toEqual({
      p_org: ORG,
      p_mode: 'deposit',
      p_percent: 30,
      p_hold_minutes: 120,
      p_forfeit: 'deposit',
    })
    await save({ mode: 'full', percent: 30, holdMinutes: 15, forfeit: 'full' })
    expect(calls('set_booking_payment')[1][1].p_percent).toBeNull()
  })

  it.each([
    { mode: 'deposit' as const, percent: null, holdMinutes: 120, forfeit: 'full' as const },
    { mode: 'deposit' as const, percent: 101, holdMinutes: 120, forfeit: 'full' as const },
    { mode: 'full' as const, percent: null, holdMinutes: 14, forfeit: 'full' as const },
    { mode: 'full' as const, percent: null, holdMinutes: 4321, forfeit: 'full' as const },
  ])('valor fora dos limites é recusado sem chegar ao banco', async (input) => {
    expect((await save(input)).error).toBe('invalidValue')
    expect(calls('set_booking_payment')).toHaveLength(0)
  })

  it('sem a permissão de horários não grava', async () => {
    db.denied = new Set(['clinic_settings.hours_edit'])
    expect(
      (await save({ mode: 'off', percent: null, holdMinutes: 120, forfeit: 'full' })).error,
    ).toBe('forbidden')
  })
})

describe('contas da agenda com Aguardando pagamento', () => {
  it('a turma conta a pré-marcação como vaga ocupada', () => {
    const items = [{ status: 'pending_payment' as const }, { status: 'cancelled' as const }]
    expect(groupSummary(items, 2)).toEqual({ enrolled: 1, capacity: 2, full: false })
  })

  it('o contador do Mês separa as aguardando pagamento e não as chama de sem registro', () => {
    const past = '2027-03-10T10:00:00.000Z'
    const counts = monthDayCounts(
      [{ status: 'pending_payment', endsAt: past }],
      '2027-03-11T10:00:00.000Z',
    )
    expect(counts.pendingPayment).toBe(1)
    expect(counts.unrecorded).toBe(0)
  })
})
