// Painel do atendimento: situação, edição, exclusão, pacote e leitura. Toda ação usa a clínica
// ativa; editar e excluir conferem o updated_at que a tela viu; quem não vê o financeiro não
// recebe valor nenhum.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { updateAppointment } from '@/lib/agenda/edit-actions'
import {
  deleteAppointment,
  getAppointmentDetail,
  setAppointmentSalesOwner,
  setAppointmentStatus,
} from '@/lib/agenda/panel-actions'
import { getAppointmentSaleOptions, moveAppointmentToSale } from '@/lib/agenda/sale-link-actions'
import { INITIAL_APPOINTMENT_STATE } from '@/lib/agenda/schema'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'
const SALE = 'd0000000-0000-4000-8000-00000000000d'
const OTHER = 'e0000000-0000-4000-8000-00000000000e'
const SEEN = '2027-03-01T09:00:00.123456+00:00'

type Query = {
  table: string
  op: 'select' | 'update' | 'delete'
  columns?: string
  values?: Record<string, unknown>
  filters: [string, string, unknown][]
}

const db = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  written: [] as Record<string, unknown>[],
  writeError: null as null | { message: string; code?: string },
  queries: [] as unknown[],
  rpc: vi.fn(),
  grants: new Map<string, { scope: string; level: string | null }>(),
}))

vi.mock('@/lib/tenancy/active-org', () => ({
  getActiveOrg: async () => ({
    id: 'b0000000-0000-4000-8000-00000000000b',
    name: 'Clínica B',
    country: 'PT',
    currency: 'EUR',
    locale: 'pt-PT',
    timezone: 'Europe/Lisbon',
  }),
}))
vi.mock('@/lib/auth/guards', () => ({
  checkPermission: async (key: string) => ({ allowed: db.grants.has(key) }),
  getMyPermissions: async () => db.grants,
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))
vi.mock('@/lib/supabase/server', () => {
  const from = (table: string) => {
    const query: Query = { table, op: 'select', filters: [] }
    db.queries.push(query)
    const result = () => {
      if (query.op === 'select') return { data: db.rows[table] ?? [], error: null }
      return { data: db.writeError ? null : db.written, error: db.writeError }
    }
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) => resolve(result()),
      maybeSingle: async () => ({ data: (db.rows[table] ?? [])[0] ?? null, error: null }),
      select: (columns: string) => {
        if (query.op === 'select') query.columns = columns
        return chain
      },
      update: (values: Record<string, unknown>) => {
        query.op = 'update'
        query.values = values
        return chain
      },
      delete: () => {
        query.op = 'delete'
        return chain
      },
    }
    for (const name of ['gte', 'gt', 'lt', 'limit', 'order', 'is', 'range'])
      chain[name] = () => chain
    for (const name of ['eq', 'neq', 'in']) {
      chain[name] = (column: string, value: unknown) => {
        query.filters.push([name, column, value])
        return chain
      }
    }
    return chain
  }
  const client = { rpc: db.rpc, from }
  return {
    createAuditedServerClient: async () => client,
    createSupabaseServerClient: async () => client,
    getSessionUser: async () => ({ id: 'c0000000-0000-4000-8000-00000000000c' }),
  }
})

const queries = (table: string, op?: Query['op']) =>
  (db.queries as Query[]).filter((q) => q.table === table && (!op || q.op === op))
const grant = (...keys: string[]) => {
  db.grants = new Map(
    keys.map((key) => [
      key,
      { scope: 'team', level: key === 'agenda.change_status' ? 'free' : null },
    ]),
  )
}

// Segunda-feira, 15/03/2027, 10:00 em Lisboa.
const appointment = (extra: Record<string, unknown> = {}) => ({
  id: ID,
  patient_id: ID,
  service_id: ID,
  room_id: null,
  professional_user_id: ID,
  starts_at: '2027-03-15T10:00:00+00:00',
  duration_min: 60,
  status: 'scheduled',
  charge_kind: 'single',
  price_cents: 15000,
  sale_id: null,
  sales_owner_user_id: null,
  notes: null,
  updated_at: SEEN,
  ...extra,
})

beforeEach(() => {
  vi.clearAllMocks()
  db.queries = []
  db.written = [{ id: ID }]
  db.writeError = null
  db.rows = {
    appointments: [appointment()],
    services: [
      {
        id: ID,
        name: 'Fisioterapia',
        duration_min: 60,
        is_group_class: false,
        sells_single: true,
      },
    ],
    rooms: [],
    business_hours: [1, 2, 3, 4, 5].map((weekday) => ({
      weekday,
      is_open: true,
      opens_at: '08:00',
      closes_at: '18:00',
    })),
    clinic_holidays: [],
    finance_entries: [],
  }
  db.rpc.mockImplementation(async () => ({ data: [], error: null }))
  grant('agenda.view', 'agenda.edit', 'agenda.delete', 'agenda.change_status')
})

const edit = (extra: Record<string, string> = {}) => {
  const data = new FormData()
  const values = {
    updated_at: SEEN,
    service_id: ID,
    charge: 'single',
    price: '',
    professional_id: ID,
    date: '2027-03-15',
    time: '10:00',
    duration_min: '60',
    room_id: '',
    status: 'scheduled',
    notes: '',
    sales_owner_id: '',
    confirm_issues: '',
    ...extra,
  }
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return updateAppointment(ORG, ID, INITIAL_APPOINTMENT_STATE, data)
}
const saved = () => queries('appointments', 'update')[0]
const known = (key: string) => {
  for (const messages of [ptBR, ptPT]) {
    expect(messages.agenda.schedule.errors).toHaveProperty(key)
  }
}

describe('setAppointmentStatus', () => {
  it('muda pela função do banco, na clínica ativa', async () => {
    expect(await setAppointmentStatus(ORG, ID, 'done')).toEqual({ ok: true, error: null })
    expect(db.rpc).toHaveBeenCalledWith('set_appointment_status', {
      p_org: ORG,
      p_id: ID,
      p_status: 'done',
      p_reason_id: null,
      p_note: null,
    })
  })

  it('Falta leva o motivo e a observação aparada', async () => {
    expect(
      await setAppointmentStatus(ORG, ID, 'no_show', { reasonId: OTHER, note: '  ligou  ' }),
    ).toEqual({ ok: true, error: null })
    expect(db.rpc).toHaveBeenCalledWith('set_appointment_status', {
      p_org: ORG,
      p_id: ID,
      p_status: 'no_show',
      p_reason_id: OTHER,
      p_note: 'ligou',
    })
  })

  it.each(['no_show', 'cancelled'])('%s sem motivo não chega ao banco', async (status) => {
    expect((await setAppointmentStatus(ORG, ID, status)).error).toBe('reasonRequired')
    expect(db.rpc).not.toHaveBeenCalled()
    known('reasonRequired')
  })

  it('observação com mais de 200 caracteres é recusada', async () => {
    const reason = { reasonId: OTHER, note: 'x'.repeat(201) }
    expect((await setAppointmentStatus(ORG, ID, 'no_show', reason)).error).toBe('invalidValue')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('situação inventada não chega ao banco', async () => {
    expect((await setAppointmentStatus(ORG, ID, 'apagado')).error).toBe('invalidValue')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['status_via_record', '42501', 'statusViaRecord'],
    ['appointment_not_found', '22023', 'appointmentNotFound'],
    ['sale_exhausted', '23514', 'saleExhausted'],
    ['status_reason_invalid', '23514', 'reasonInvalid'],
    ['sale_cancelled', '23514', 'saleCancelled'],
    ['room_full', '23514', 'roomFull'],
    // 1.11-a: reabrir o desmarcado de um paciente excluído diz o motivo.
    ['patient_archived', '23514', 'patientArchived'],
  ])('erro do banco %s vira texto', async (message, code, key) => {
    db.rpc.mockResolvedValue({ data: null, error: { message, code } })
    expect((await setAppointmentStatus(ORG, ID, 'scheduled')).error).toBe(key)
    known(key)
  })
})

describe('updateAppointment', () => {
  it('trocar para Falta pede o motivo e o grava com a observação', async () => {
    expect((await edit({ status: 'no_show' })).fieldErrors).toEqual({ reason: 'pickReason' })
    expect(queries('appointments', 'update')).toHaveLength(0)
    known('pickReason')
    expect(
      (await edit({ status: 'no_show', status_reason_id: OTHER, status_note: ' x ' })).ok,
    ).toBe(true)
    expect(saved().values).toMatchObject({
      status: 'no_show',
      status_reason_id: OTHER,
      status_reason: 'x',
    })
  })

  it('sem ver o valor: campo vazio mantém o preço; grava só se ninguém mudou', async () => {
    expect(await edit({ notes: 'Trazer exames' })).toMatchObject({ ok: true })
    expect(saved().values).toMatchObject({
      charge_kind: 'single',
      sale_id: null,
      notes: 'Trazer exames',
      // O mesmo instante gravado, sem recalcular.
      starts_at: '2027-03-15T10:00:00+00:00',
    })
    // 1.32c: o preço não é lido nem regravado; fica o que está no banco.
    expect(saved().values).not.toHaveProperty('price_cents')
    expect(saved().values).not.toHaveProperty('price_note')
    for (const q of queries('appointments', 'select')) expect(q.columns).not.toMatch(/price_/)
    expect(saved().values).not.toHaveProperty('status')
    expect(saved().values).not.toHaveProperty('patient_id')
    expect(saved().filters).toEqual(
      expect.arrayContaining([
        ['eq', 'id', ID],
        ['eq', 'organization_id', ORG],
        ['eq', 'updated_at', SEEN],
      ]),
    )
  })

  it('atendimento mudado desde que a tela abriu: nada é gravado', async () => {
    expect((await edit({ updated_at: '2027-03-01T08:00:00+00:00' })).error).toBe(
      'appointmentChanged',
    )
    expect(queries('appointments', 'update')).toHaveLength(0)
    known('appointmentChanged')
  })

  it('mudança entre a leitura e a gravação (0 linhas) também é avisada', async () => {
    db.written = []
    expect((await edit({ notes: 'x' })).error).toBe('appointmentChanged')
  })

  it('trocar o serviço pede o valor', async () => {
    // 1.43: só quem vê valores lê o preço de tabela (service_price_list); sem preço de tabela, pede o valor.
    grant('agenda.view', 'agenda.edit', 'finance.view')
    const result = await edit({ service_id: OTHER })
    expect(result.fieldErrors).toEqual({ price: 'invalidPrice' })
    expect(queries('appointments', 'update')).toHaveLength(0)
  })

  it('cortesia zera valor e venda', async () => {
    grant('agenda.view', 'agenda.edit', 'agenda.create', 'agenda.courtesy')
    db.rows.appointments = [
      appointment({ charge_kind: 'package', price_cents: null, sale_id: SALE }),
    ]
    await edit({ charge: 'courtesy' })
    expect(saved().values).toMatchObject({
      charge_kind: 'courtesy',
      price_cents: null,
      sale_id: null,
    })
  })

  it('passar para Cortesia sem "Marcar atendimento como cortesia" é recusado no campo', async () => {
    const result = await edit({ charge: 'courtesy' })
    expect(result).toMatchObject({ ok: false, fieldErrors: { charge: 'courtesyNotAllowed' } })
    expect(queries('appointments', 'update')).toHaveLength(0)
    known('courtesyNotAllowed')
  })

  it('a cortesia já gravada continua sem a permissão (não muda a cobrança)', async () => {
    db.rows.appointments = [appointment({ charge_kind: 'courtesy', price_cents: null })]
    expect(await edit({ charge: 'courtesy', notes: 'x' })).toMatchObject({ ok: true })
    expect(saved().values).toMatchObject({ charge_kind: 'courtesy', notes: 'x' })
  })

  it('erro do banco courtesy_not_allowed vira texto', async () => {
    grant('agenda.view', 'agenda.edit', 'agenda.create', 'agenda.courtesy')
    db.writeError = { message: 'courtesy_not_allowed', code: '42501' }
    expect((await edit({ charge: 'courtesy' })).error).toBe('courtesyNotAllowed')
  })

  it('"manter" preserva o pacote; com outro serviço pede nova cobrança', async () => {
    db.rows.appointments = [
      appointment({ charge_kind: 'package', price_cents: null, sale_id: SALE }),
    ]
    await edit({ charge: 'keep' })
    expect(saved().values).toMatchObject({ charge_kind: 'package', sale_id: SALE })
    db.queries = []
    const result = await edit({ charge: 'keep', service_id: OTHER })
    expect(result.fieldErrors).toEqual({ charge: 'pickCharge' })
  })

  it('remarcar avisa do horário sem contar o próprio atendimento', async () => {
    db.rows.appointments = [appointment()]
    // Domingo: fechado.
    const result = await edit({ date: '2027-03-14' })
    expect(result.issues).toContain('clinic_closed')
    expect(queries('appointments').some((q) => q.filters.some((f) => f[0] === 'neq'))).toBe(true)
    expect(queries('appointments', 'update')).toHaveLength(0)
  })

  it('só a observação não passa pelos avisos de horário', async () => {
    db.rows.appointments = [appointment({ starts_at: '2027-03-14T10:00:00+00:00' })]
    expect((await edit({ date: '2027-03-14', notes: 'x' })).ok).toBe(true)
  })

  it('situação mudada vai junto', async () => {
    await edit({ status: 'done' })
    expect(saved().values).toMatchObject({
      status: 'done',
      status_reason_id: null,
      status_reason: null,
    })
  })

  it('cobrança paga vira texto', async () => {
    grant('agenda.view', 'agenda.edit', 'agenda.create', 'agenda.courtesy')
    db.writeError = { message: 'charge_already_paid', code: '23514' }
    expect((await edit({ charge: 'courtesy' })).error).toBe('chargeAlreadyPaid')
    known('chargeAlreadyPaid')
  })
})

describe('responsável pela venda e exclusão', () => {
  it('responsável: grava só se ninguém mudou', async () => {
    expect((await setAppointmentSalesOwner(ORG, ID, SEEN, OTHER)).ok).toBe(true)
    expect(saved().values).toEqual({ sales_owner_user_id: OTHER })
    expect(saved().filters).toContainEqual(['eq', 'updated_at', SEEN])
  })

  it('excluir passa pela função do banco, com a clínica e o que a tela viu', async () => {
    db.rpc.mockResolvedValue({ data: true, error: null })
    expect((await deleteAppointment(ORG, ID, SEEN)).ok).toBe(true)
    expect(db.rpc).toHaveBeenCalledWith('delete_appointment', {
      p_org: ORG,
      p_appointment_id: ID,
      p_seen_updated_at: SEEN,
      p_reason: null,
    })
    expect(queries('appointments', 'delete')).toHaveLength(0)
    db.rpc.mockResolvedValue({ data: false, error: null })
    expect((await deleteAppointment(ORG, ID, SEEN)).error).toBe('appointmentChanged')
    db.rpc.mockResolvedValue({
      data: null,
      error: { message: 'charge_already_paid', code: '23514' },
    })
    expect((await deleteAppointment(ORG, ID, SEEN)).error).toBe('chargeAlreadyPaid')
  })

  it('o motivo da exclusão vai aparado ao banco', async () => {
    db.rpc.mockResolvedValue({ data: true, error: null })
    expect((await deleteAppointment(ORG, ID, SEEN, '  lançado por engano  ')).ok).toBe(true)
    expect(db.rpc).toHaveBeenCalledWith('delete_appointment', {
      p_org: ORG,
      p_appointment_id: ID,
      p_seen_updated_at: SEEN,
      p_reason: 'lançado por engano',
    })
  })

  it.each(['abc', '    abc  ', 'x'.repeat(201)])(
    'motivo %j fora de 5 a 200 caracteres não chega ao banco',
    async (reason) => {
      expect((await deleteAppointment(ORG, ID, SEEN, reason)).error).toBe('invalidReason')
      expect(db.rpc).not.toHaveBeenCalled()
      known('invalidReason')
    },
  )

  it('motivo de exatamente 5 e de 200 caracteres passa', async () => {
    db.rpc.mockResolvedValue({ data: true, error: null })
    expect((await deleteAppointment(ORG, ID, SEEN, 'abcde')).ok).toBe(true)
    expect((await deleteAppointment(ORG, ID, SEEN, 'x'.repeat(200))).ok).toBe(true)
  })

  it('banco pede motivo (marcação Realizada): vira reasonRequired', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: 'reason_required', code: '23514' } })
    expect((await deleteAppointment(ORG, ID, SEEN)).error).toBe('reasonRequired')
    known('reasonRequired')
  })

  it('sem a permissão nada é gravado', async () => {
    grant('agenda.view')
    expect((await deleteAppointment(ORG, ID, SEEN)).error).toBe('forbidden')
    expect((await edit()).error).toBe('forbidden')
    expect(db.queries).toHaveLength(0)
  })
})

describe('usar em um pacote', () => {
  it('vincula pela função do banco, com o que a tela viu', async () => {
    expect((await moveAppointmentToSale(ORG, ID, SALE, SEEN)).ok).toBe(true)
    expect(db.rpc).toHaveBeenCalledWith('move_appointment_to_sale', {
      p_org: ORG,
      p_appointment_id: ID,
      p_sale_id: SALE,
      p_seen_updated_at: SEEN,
    })
  })

  it.each([
    ['charge_already_paid', 'chargeAlreadyPaid'],
    ['sale_not_found', 'saleUnavailable'],
    ['appointment_changed', 'appointmentChanged'],
    ['sale_exhausted', 'saleExhausted'],
  ])('erro do banco %s vira texto', async (message, key) => {
    db.rpc.mockResolvedValue({ data: null, error: { message, code: '23514' } })
    expect((await moveAppointmentToSale(ORG, ID, SALE, SEEN)).error).toBe(key)
    known(key)
  })

  it('as opções vêm da função do banco; sem valor fica nulo', async () => {
    db.rpc.mockResolvedValue({
      data: [
        {
          sale_id: SALE,
          kind: 'package',
          quantity: 5,
          remaining: 5,
          unscheduled: 5,
          valid_until: null,
          period_end: null,
          sold_on: '2027-01-02',
          payment_mode: 'per_session',
          unit_price_cents: null,
        },
      ],
      error: null,
    })
    const result = await getAppointmentSaleOptions(ORG, ID)
    expect(db.rpc).toHaveBeenCalledWith('appointment_sale_options', {
      p_org: ORG,
      p_appointment_id: ID,
    })
    expect(result.options).toEqual([
      expect.objectContaining({ saleId: SALE, paymentMode: 'per_session', unitPriceCents: null }),
    ])
  })
})

describe('getAppointmentDetail', () => {
  beforeEach(() => {
    db.rpc.mockImplementation(async (name: string) => {
      if (name === 'patient_labels') {
        return {
          data: [{ id: ID, full_name: 'Maria Alves', preferred_name: null, phone_e164: null }],
          error: null,
        }
      }
      if (name === 'appointment_charge_status') return { data: 'pending', error: null }
      return { data: [], error: null }
    })
  })

  it('sem ver o financeiro: tipo e Pendente, sem valor e sem ler lançamento', async () => {
    grant('agenda.view')
    const result = await getAppointmentDetail(ORG, ID)
    expect(result.detail).toMatchObject({
      chargeKind: 'single',
      chargeStatus: 'pending',
      seeMoney: false,
      priceCents: null,
      entry: null,
    })
    expect(queries('finance_entries')).toHaveLength(0)
    for (const q of queries('appointments')) expect(q.columns).not.toContain('price_cents')
    expect(JSON.stringify(result.detail)).not.toContain('15000')
  })

  it('sem ver o financeiro: não chama a função do preço', async () => {
    grant('agenda.view')
    await getAppointmentDetail(ORG, ID)
    expect(db.rpc).not.toHaveBeenCalledWith('appointment_prices', expect.anything())
  })

  // 1.32c: as colunas de preço não são legíveis pela API; o valor vem de appointment_prices.
  const withoutPrice = () => {
    const row = { ...appointment() } as Record<string, unknown>
    delete row.price_cents
    return row
  }
  const prices = (row: Record<string, unknown>) => {
    const base = db.rpc.getMockImplementation()!
    db.rpc.mockImplementation(async (name: string, args: unknown) =>
      name === 'appointment_prices' ? { data: [row], error: null } : base(name, args),
    )
  }

  it('com finance.view o valor vem de appointment_prices, filtrado pela clínica', async () => {
    grant('agenda.view', 'finance.view')
    db.rows.appointments = [withoutPrice()]
    prices({
      id: ID,
      price_cents: 15000,
      price_note: null,
      price_changed_by: null,
      price_changed_at: null,
    })
    const result = await getAppointmentDetail(ORG, ID)
    expect(result.detail).toMatchObject({
      seeMoney: true,
      priceCents: 15000,
      ownPriceCents: 15000,
      priceChange: null,
    })
    expect(db.rpc).toHaveBeenCalledWith('appointment_prices', { p_org: ORG, p_ids: [ID] })
    for (const q of queries('appointments')) expect(q.columns).not.toMatch(/price_/)
    for (const q of db.queries as Query[]) {
      expect(q.filters).toContainEqual(['eq', 'organization_id', ORG])
    }
  })

  it('preço fora da tabela: quando e por quê vêm da função', async () => {
    grant('agenda.view', 'patients.finance_view')
    db.rows.appointments = [withoutPrice()]
    prices({
      id: ID,
      price_cents: 12000,
      price_note: 'Desconto combinado',
      price_changed_by: OTHER,
      price_changed_at: '2027-03-10T12:00:00+00:00',
    })
    const result = await getAppointmentDetail(ORG, ID)
    expect(result.detail).toMatchObject({
      priceCents: 12000,
      priceChange: { at: '2027-03-10T12:00:00+00:00', note: 'Desconto combinado' },
    })
  })

  it('erro na função do preço: painel não abre (erro genérico)', async () => {
    grant('agenda.view', 'finance.view')
    db.rows.appointments = [withoutPrice()]
    const base = db.rpc.getMockImplementation()!
    db.rpc.mockImplementation(async (name: string, args: unknown) =>
      name === 'appointment_prices' ? { data: null, error: { message: 'boom' } } : base(name, args),
    )
    expect(await getAppointmentDetail(ORG, ID)).toMatchObject({ ok: false, error: 'generic' })
  })

  it('erro na conta da sessão do pacote não derruba o painel: fica sem número', async () => {
    grant('agenda.view')
    db.rows.appointments = [{ ...db.rows.appointments[0], charge_kind: 'package', sale_id: SALE }]
    db.rpc.mockImplementation(async (name: string) => {
      if (name === 'session_numbers') return { data: null, error: { message: 'boom' } }
      if (name === 'appointment_charge_status') return { data: 'pending', error: null }
      return { data: [], error: null }
    })
    const result = await getAppointmentDetail(ORG, ID)
    expect(result.detail).toMatchObject({ chargeKind: 'package', session: null })
  })

  it('atendimento que não se vê: não achado', async () => {
    grant('agenda.view')
    db.rows.appointments = []
    expect(await getAppointmentDetail(ORG, ID)).toMatchObject({
      ok: false,
      error: 'appointmentNotFound',
    })
  })
})
