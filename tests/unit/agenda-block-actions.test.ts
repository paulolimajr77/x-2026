// Bloqueios (criar, editar a série, apagar) e a remarcação por arrastar ou teclado. A clínica é
// a ativa; a remarcação confere o updated_at, avisa sobre o horário e não toca na cobrança.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { moveAppointment, type MoveInput } from '@/lib/agenda/edit-actions'
import { createBlocks, deleteBlock, updateBlock } from '@/lib/agenda/block-actions'
import { INITIAL_BLOCK_STATE } from '@/lib/agenda/block-schema'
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
    // Como o servidor: nunca mais de 1000 linhas por pedido.
    let page: [number, number] = [0, 999]
    const result = () => {
      if (query.op === 'select') {
        return { data: (db.rows[table] ?? []).slice(page[0], page[1] + 1), error: null }
      }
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
    for (const name of ['gte', 'gt', 'lt', 'limit', 'order', 'is']) chain[name] = () => chain
    chain.range = (first: number, last: number) => {
      page = [first, Math.min(last, first + 999)]
      return chain
    }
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

const block = (extra: Record<string, unknown> = {}) => ({
  id: ID,
  series_id: null,
  professional_user_id: ID,
  // Terça-feira, 16/03/2027, 12:00 às 13:00 em Lisboa.
  starts_at: '2027-03-16T12:00:00+00:00',
  ends_at: '2027-03-16T13:00:00+00:00',
  updated_at: SEEN,
  ...extra,
})
const appointment = (extra: Record<string, unknown> = {}) => ({
  id: ID,
  service_id: ID,
  room_id: null,
  professional_user_id: ID,
  starts_at: '2027-03-15T09:00:00+00:00',
  duration_min: 60,
  status: 'scheduled',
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
    agenda_blocks: [],
    services: [{ id: ID, name: 'Fisioterapia', duration_min: 60, is_group_class: false }],
    business_hours: [1, 2, 3, 4, 5].map((weekday) => ({
      weekday,
      is_open: true,
      opens_at: '08:00',
      closes_at: '18:00',
    })),
    clinic_holidays: [],
  }
  db.rpc.mockImplementation(async () => ({ data: 1, error: null }))
  grant(
    'agenda.view',
    'agenda.edit',
    'agenda.blocks_create',
    'agenda.blocks_edit',
    'agenda.blocks_delete',
  )
})

const form = (values: Record<string, string | string[]>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) {
    for (const item of [value].flat()) data.append(name, item)
  }
  return data
}
const period = (extra: Record<string, string> = {}) =>
  form({
    mode: 'period',
    professional_id: ID,
    reason: 'Almoço',
    start_date: '2027-03-16',
    start_time: '12:00',
    end_date: '2027-03-16',
    end_time: '13:00',
    seen_updated_at: SEEN,
    seen_series_updated_at: SEEN,
    ...extra,
  })
const repeat = (extra: Record<string, string | string[]> = {}) =>
  form({
    mode: 'repeat',
    professional_id: ID,
    reason: '',
    weekday: ['2'],
    from: '12:00',
    to: '13:00',
    from_date: '2026-12-01',
    until_date: '2026-12-29',
    ...extra,
  })
const create = (data: FormData) => createBlocks(ORG, INITIAL_BLOCK_STATE, data)
const sent = () => db.rpc.mock.calls[0][1] as { p_org: string; p_blocks: Record<string, unknown>[] }
const known = (key: string) => {
  for (const messages of [ptBR, ptPT]) expect(messages.agenda.blocks.errors).toHaveProperty(key)
}

describe('createBlocks', () => {
  it('período vira um bloqueio na clínica ativa, em UTC', async () => {
    expect((await create(period())).ok).toBe(true)
    expect(db.rpc.mock.calls[0][0]).toBe('create_agenda_blocks')
    expect(sent()).toEqual({
      p_org: ORG,
      p_blocks: [
        {
          professional_user_id: ID,
          starts_at: '2027-03-16T12:00:00.000Z',
          ends_at: '2027-03-16T13:00:00.000Z',
          reason: 'Almoço',
          series_id: null,
        },
      ],
    })
  })

  it('terças de dezembro viram cinco bloqueios da mesma série', async () => {
    expect((await create(repeat())).ok).toBe(true)
    const blocks = sent().p_blocks
    expect(blocks).toHaveLength(5)
    expect(new Set(blocks.map((b) => b.series_id)).size).toBe(1)
    expect(blocks[0].series_id).toEqual(expect.any(String))
    expect(blocks[0].reason).toBeNull()
  })

  it.each([
    [period({ end_time: '12:00' }), 'end_time', 'endBeforeStart'],
    [period({ reason: 'x'.repeat(121) }), 'reason', 'reasonTooLong'],
    [repeat({ weekday: [] }), 'weekdays', 'pickWeekday'],
    [repeat({ to: '12:00' }), 'to', 'endBeforeStart'],
    [repeat({ until_date: '2026-11-01' }), 'until_date', 'endBeforeStart'],
    [
      repeat({ weekday: ['1', '2', '3', '4', '5', '6', '7'], until_date: '2028-01-04' }),
      'until_date',
      'tooMany',
    ],
    [repeat({ weekday: ['1'], until_date: '2026-12-02' }), 'until_date', 'noOccurrences'],
  ])('recusa sem gravar (%#)', async (data, field, key) => {
    const state = await create(data)
    expect(state.ok).toBe(false)
    expect(state.fieldErrors[field]).toBe(key)
    known(key)
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('sem agenda.blocks_create não grava', async () => {
    grant('agenda.view')
    expect((await create(period())).error).toBe('forbidden')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('erro do banco vira chave de texto', async () => {
    db.rpc.mockResolvedValue({
      data: null,
      error: { message: 'invalid_professional', code: '23514' },
    })
    expect((await create(period())).error).toBe('invalidProfessional')
    known('invalidProfessional')
  })
})

describe('updateBlock', () => {
  const edit = (extra: Record<string, string> = {}) =>
    updateBlock(ORG, ID, INITIAL_BLOCK_STATE, period({ scope: 'one', ...extra }))

  it('"só este" muda só o bloqueio, lido na clínica ativa', async () => {
    db.rows.agenda_blocks = [block({ series_id: OTHER })]
    expect((await edit({ end_time: '14:00' })).ok).toBe(true)
    expect(queries('agenda_blocks')[0].filters).toContainEqual(['eq', 'organization_id', ORG])
    expect(db.rpc.mock.calls[0][0]).toBe('update_agenda_blocks')
    expect(sent().p_blocks).toEqual([
      expect.objectContaining({ id: ID, ends_at: '2027-03-16T14:00:00.000Z' }),
    ])
  })

  it('"toda a série" leva o horário novo e mantém o dia de cada um', async () => {
    db.rows.agenda_blocks = [
      block({ series_id: OTHER }),
      block({
        id: SALE,
        series_id: OTHER,
        starts_at: '2027-03-30T11:00:00+00:00',
        ends_at: '2027-03-30T12:00:00+00:00',
      }),
    ]
    expect((await edit({ scope: 'series', start_time: '15:00', end_time: '16:00' })).ok).toBe(true)
    expect(sent().p_blocks.map((b) => b.starts_at)).toEqual([
      '2027-03-16T15:00:00.000Z',
      // Já no horário de verão de Lisboa (UTC+1).
      '2027-03-30T14:00:00.000Z',
    ])
  })

  it('leva a versão lida de cada um e diz quantos mudaram', async () => {
    db.rows.agenda_blocks = [block({ series_id: OTHER }), block({ id: SALE, series_id: OTHER })]
    db.rpc.mockImplementation(async () => ({ data: 2, error: null }))
    const state = await edit({ scope: 'series' })
    expect(state).toMatchObject({ ok: true, count: 2 })
    expect(db.rpc.mock.calls[0][1]).toMatchObject({ p_series: OTHER })
    expect(sent().p_blocks.map((b) => b.updated_at)).toEqual([SEEN, SEEN])
  })

  it('versão antiga na tela é recusada sem gravar', async () => {
    db.rows.agenda_blocks = [block({ updated_at: '2027-03-02T09:00:00.000000+00:00' })]
    expect((await edit()).error).toBe('blockChanged')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('sem a versão vista não grava', async () => {
    db.rows.agenda_blocks = [block()]
    expect((await edit({ seen_updated_at: '' })).error).toBe('blockChanged')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('série com bloqueio que a pessoa não pode mudar: nada muda, com aviso próprio', async () => {
    db.rows.agenda_blocks = [block({ series_id: OTHER })]
    db.rpc.mockImplementation(async () => ({
      data: null,
      error: { message: 'series_partial', code: '23514' },
    }))
    expect((await edit({ scope: 'series' })).error).toBe('seriesPartial')
    known('seriesPartial')
  })

  it('na série, mudança em outra data depois que a tela leu também recusa', async () => {
    db.rows.agenda_blocks = [block({ series_id: OTHER })]
    const state = await edit({
      scope: 'series',
      seen_series_updated_at: '2027-02-01T09:00:00.000000+00:00',
    })
    expect(state.error).toBe('blockChanged')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('na série o dia não muda', async () => {
    db.rows.agenda_blocks = [block({ series_id: OTHER })]
    const state = await edit({ scope: 'series', start_date: '2027-03-17', end_date: '2027-03-17' })
    expect(state.fieldErrors.start_date).toBe('seriesDate')
    known('seriesDate')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('bloqueio que sumiu é avisado', async () => {
    expect((await edit()).error).toBe('blockChanged')
    known('blockChanged')
  })
})

describe('deleteBlock', () => {
  it('apaga só este, na clínica ativa', async () => {
    db.rows.agenda_blocks = [block({ series_id: OTHER })]
    expect(await deleteBlock(ORG, ID, 'one')).toEqual({ ok: true, error: null, count: 1 })
    const removed = queries('agenda_blocks', 'delete')[0]
    expect(removed.filters).toEqual([
      ['eq', 'organization_id', ORG],
      ['eq', 'id', ID],
    ])
  })

  it('apaga a série inteira pela função do banco e diz quantos', async () => {
    db.rows.agenda_blocks = [block({ series_id: OTHER })]
    db.rpc.mockImplementation(async () => ({ data: 3, error: null }))
    expect(await deleteBlock(ORG, ID, 'series')).toEqual({ ok: true, error: null, count: 3 })
    expect(db.rpc.mock.calls[0]).toEqual(['delete_agenda_series', { p_org: ORG, p_series: OTHER }])
    expect(queries('agenda_blocks', 'delete')).toHaveLength(0)
  })

  it('série que só em parte é da pessoa não é apagada', async () => {
    db.rows.agenda_blocks = [block({ series_id: OTHER })]
    db.rpc.mockImplementation(async () => ({
      data: null,
      error: { message: 'series_partial', code: '23514' },
    }))
    expect(await deleteBlock(ORG, ID, 'series')).toEqual({ ok: false, error: 'seriesPartial' })
  })

  it('nada apagado (sem alcance) é avisado', async () => {
    db.rows.agenda_blocks = [block()]
    db.written = []
    expect(await deleteBlock(ORG, ID, 'one')).toEqual({ ok: false, error: 'blockChanged' })
  })
})

describe('moveAppointment', () => {
  const move = (extra: Partial<MoveInput> = {}) =>
    moveAppointment(ORG, ID, {
      date: '2027-03-15',
      time: '11:00',
      professionalId: null,
      roomId: null,
      seenUpdatedAt: SEEN,
      confirmIssues: false,
      ...extra,
    })
  const saved = () => queries('appointments', 'update')[0]

  it('muda só o início, conferindo clínica e updated_at', async () => {
    expect(await move()).toEqual({ ok: true, error: null, issues: [] })
    expect(saved().values).toEqual({ starts_at: '2027-03-15T11:00:00.000Z' })
    expect(saved().filters).toContainEqual(['eq', 'organization_id', ORG])
    expect(saved().filters).toContainEqual(['eq', 'updated_at', SEEN])
  })

  it('só a sala: sem aviso de horário e o instante fica', async () => {
    db.rows.agenda_blocks = [
      block({ starts_at: '2027-03-15T09:00:00+00:00', ends_at: '2027-03-15T10:00:00+00:00' }),
    ]
    expect((await move({ time: '09:00', roomId: OTHER })).ok).toBe(true)
    expect(saved().values).toEqual({ room_id: OTHER })
  })

  it('cair num bloqueio recusa e não grava, mesmo "confirmado" (1.48)', async () => {
    db.rows.agenda_blocks = [
      block({ starts_at: '2027-03-15T11:00:00+00:00', ends_at: '2027-03-15T12:00:00+00:00' }),
    ]
    expect(await move()).toEqual({ ok: false, error: null, issues: ['blocked'] })
    expect(saved()).toBeUndefined()
    expect(await move({ confirmIssues: true })).toEqual({
      ok: false,
      error: null,
      issues: ['blocked'],
    })
    expect(saved()).toBeUndefined()
  })

  it('profissional ocupado só avisa; confirmado, grava', async () => {
    db.rows.appointments.push(
      appointment({
        id: OTHER,
        starts_at: '2027-03-15T11:00:00+00:00',
        ends_at: '2027-03-15T12:00:00+00:00',
      }),
    )
    expect((await move()).issues).toEqual(['professional_busy'])
    expect((await move({ confirmIssues: true })).ok).toBe(true)
  })

  it.each([
    ['slot_blocked', 'slotBlocked'],
    ['slot_unavailable', 'slotUnavailable'],
    ['outside_clinic_hours', 'outsideClinicHours'],
    ['clinic_closed_day', 'clinicClosedDay'],
  ])('recusa do banco %s vira texto', async (message, key) => {
    db.writeError = { message, code: '23514' }
    expect((await move()).error).toBe(key)
    for (const messages of [ptBR, ptPT]) {
      expect(messages.agenda.schedule.errors).toHaveProperty(key)
      expect(messages.sales.errors).toHaveProperty(key)
    }
  })

  it('tela velha não grava', async () => {
    expect((await move({ seenUpdatedAt: '2027-03-01T08:00:00+00:00' })).error).toBe(
      'appointmentChanged',
    )
    expect(saved()).toBeUndefined()
  })

  it.each([
    ['room_full', '23514', 'roomFull'],
    ['patient_not_visible', '42501', 'patientNotVisible'],
  ])('%s vira texto', async (message, code, key) => {
    db.writeError = { message, code }
    expect((await move({ confirmIssues: true })).error).toBe(key)
    for (const messages of [ptBR, ptPT]) expect(messages.agenda.schedule.errors).toHaveProperty(key)
  })

  it('sem agenda.edit não grava; entrada torta também não', async () => {
    expect((await move({ time: '25:00' })).error).toBe('invalidValue')
    grant('agenda.view')
    expect((await move()).error).toBe('forbidden')
    expect(saved()).toBeUndefined()
  })

  describe('trocar de profissional (1.41-1: o preço não muda)', () => {
    const single = (extra: Record<string, unknown> = {}) => {
      db.rows.appointments = [
        appointment({ charge_kind: 'single', price_cents: 9000, price_note: 'Desconto', ...extra }),
      ]
      db.rows.services = [{ ...db.rows.services[0], single_price_cents: 5000 }]
      db.rows.service_professionals = [{ single_price_cents: 7000 }]
    }

    it('avulso trocando de profissional: preço e justificativa não são tocados (1.41-1)', async () => {
      single()
      expect((await move({ professionalId: OTHER, confirmIssues: true })).ok).toBe(true)
      expect(saved().values).toEqual({
        starts_at: '2027-03-15T11:00:00.000Z',
        professional_user_id: OTHER,
      })
      expect(queries('services')).toHaveLength(0)
    })

    it('serviço sem preço avulso: trocar o profissional grava igual, sem ler preço', async () => {
      single()
      db.rows.services = [{ ...db.rows.services[0], single_price_cents: null }]
      expect((await move({ professionalId: OTHER, confirmIssues: true })).ok).toBe(true)
      expect(saved().values).toEqual({
        starts_at: '2027-03-15T11:00:00.000Z',
        professional_user_id: OTHER,
      })
    })

    it('avulso mudando só a hora: o preço não é tocado', async () => {
      single()
      expect((await move({ confirmIssues: true })).ok).toBe(true)
      expect(saved().values).toEqual({ starts_at: '2027-03-15T11:00:00.000Z' })
      expect(queries('service_professionals')).toHaveLength(0)
    })

    it.each(['package', 'courtesy', 'pending'])(
      '%s trocando profissional: o preço não é tocado',
      async (kind) => {
        single({ charge_kind: kind, price_cents: null, price_note: null })
        expect((await move({ professionalId: OTHER, confirmIssues: true })).ok).toBe(true)
        expect(saved().values).not.toHaveProperty('price_cents')
        expect(saved().values).not.toHaveProperty('price_note')
      },
    )
  })

  it('avisa do bloqueio mesmo depois dos primeiros mil do período', async () => {
    const outro = block({
      starts_at: '2027-03-14T12:00:00+00:00',
      ends_at: '2027-03-14T13:00:00+00:00',
    })
    db.rows.agenda_blocks = [...Array.from({ length: 1000 }, () => outro), block()]
    const result = await move({ date: '2027-03-16', time: '12:00' })
    expect(result.issues).toContain('blocked')
  })
})
