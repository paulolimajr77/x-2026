// Marcações em lote (1.42-h a 1.42-k): as ações de servidor de lib/agenda/bulk-actions.ts.
// Contrato: docs/agentes/contrato-1.42b.md. Cada ação usa a clínica ativa, confere a permissão da
// ação, valida a entrada com zod, monta a lista a partir da marcação (nunca da tela) e chama só
// public.bulk_update_appointments; quem decide "tudo ou nada" e a regra é o banco.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dbKey } from '@/lib/agenda/action-helpers'
import {
  bulkUpdateAppointments,
  cancelFollowingAppointments,
  getFollowingAppointments,
  getSaleFutureAppointments,
  removeSaleFutureAppointments,
  shiftFollowingAppointments,
} from '@/lib/agenda/bulk-actions'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const uid = (n: number) => `c0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const SALE = 'd0000000-0000-4000-8000-00000000000d'
const REASON = 'e0000000-0000-4000-8000-00000000000e'
const PRO = 'f0000000-0000-4000-8000-00000000000f'
const SEEN = '2027-03-01T09:00:00.123456+00:00'

type Query = { table: string; filters: [string, string, unknown][] }
const db = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  queries: [] as unknown[],
  rpc: vi.fn(),
  grants: new Set<string>(),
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
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))
vi.mock('@/lib/supabase/server', () => {
  const from = (table: string) => {
    const query: Query = { table, filters: [] }
    db.queries.push(query)
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) => resolve({ data: db.rows, error: null }),
      maybeSingle: async () => ({ data: db.rows[0] ?? null, error: null }),
    }
    for (const name of ['select', 'order', 'limit']) chain[name] = () => chain
    for (const name of ['eq', 'neq', 'in', 'gt', 'gte', 'lt', 'lte', 'is']) {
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
  }
})

const grant = (...keys: string[]) => (db.grants = new Set(keys))
const row = (n: number, extra: Record<string, unknown> = {}) => ({
  id: uid(n),
  sale_id: SALE,
  status: 'scheduled',
  starts_at: `2027-01-${String(10 + n).padStart(2, '0')}T10:00:00+00:00`,
  updated_at: SEEN,
  ...extra,
})
const item = (n: number) => ({ id: uid(n), seenUpdatedAt: SEEN })
const sent = (n: number) => ({ id: uid(n), seen_updated_at: SEEN })
const known = (key: string) => {
  for (const messages of [ptBR, ptPT]) {
    expect(messages.agenda.schedule.errors).toHaveProperty(key)
  }
}
const params = (over: Record<string, unknown>) => ({
  p_org: ORG,
  p_reason_id: undefined,
  p_reason_note: undefined,
  p_time: undefined,
  p_professional: undefined,
  p_room: undefined,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  db.queries = []
  db.rows = []
  db.rpc.mockResolvedValue({ data: null, error: null })
  grant('agenda.view', 'agenda.edit', 'agenda.delete', 'agenda.change_status')
})

describe('bulkUpdateAppointments', () => {
  it('desmarcar: chama a função do banco com a lista, o motivo e a observação aparada', async () => {
    const result = await bulkUpdateAppointments(ORG, {
      action: 'cancel',
      items: [item(1), item(2)],
      reasonId: REASON,
      note: '  chuva  ',
    })
    expect(result).toEqual({ ok: true, error: null })
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(db.rpc).toHaveBeenCalledWith(
      'bulk_update_appointments',
      params({
        p_items: [sent(1), sent(2)],
        p_action: 'cancel',
        p_reason_id: REASON,
        p_reason_note: 'chuva',
      }),
    )
  })

  it('excluir: sem motivo, hora, profissional nem sala', async () => {
    await bulkUpdateAppointments(ORG, { action: 'delete', items: [item(1)], reasonId: REASON })
    expect(db.rpc).toHaveBeenCalledWith(
      'bulk_update_appointments',
      params({ p_items: [sent(1)], p_action: 'delete' }),
    )
  })

  it('trocar: hora, profissional e sala vão como vieram; o que não veio vai nulo', async () => {
    await bulkUpdateAppointments(ORG, {
      action: 'shift',
      items: [item(1)],
      time: '15:30',
      professionalId: PRO,
    })
    expect(db.rpc).toHaveBeenCalledWith(
      'bulk_update_appointments',
      params({ p_items: [sent(1)], p_action: 'shift', p_time: '15:30', p_professional: PRO }),
    )
  })

  it('usa a clínica ativa, nunca a da tela; tela de outra clínica não chega ao banco', async () => {
    const other = 'a0000000-0000-4000-8000-00000000000a'
    const result = await bulkUpdateAppointments(other, { action: 'delete', items: [item(1)] })
    expect(result.error).toBe('clinicChanged')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['entrada que não é objeto', null],
    ['sem ação', { items: [item(1)] }],
    ['ação inventada', { action: 'archive', items: [item(1)] }],
    ['lista vazia', { action: 'delete', items: [] }],
    ['id que não é uuid', { action: 'delete', items: [{ id: 'x', seenUpdatedAt: SEEN }] }],
    ['hora no formato errado', { action: 'shift', items: [item(1)], time: '9h' }],
    ['hora que não existe', { action: 'shift', items: [item(1)], time: '25:00' }],
    ['trocar sem hora, profissional nem sala', { action: 'shift', items: [item(1)] }],
    ['profissional que não é uuid', { action: 'shift', items: [item(1)], professionalId: 'x' }],
    [
      'observação com mais de 200 caracteres',
      { action: 'cancel', items: [item(1)], reasonId: REASON, note: 'x'.repeat(201) },
    ],
  ])('entrada inválida (%s): invalidValue e nada vai ao banco', async (_, input) => {
    expect((await bulkUpdateAppointments(ORG, input)).error).toBe('invalidValue')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('versão que a tela viu fora do formato: appointmentChanged', async () => {
    const input = { action: 'delete', items: [{ id: uid(1), seenUpdatedAt: 'ontem' }] }
    expect((await bulkUpdateAppointments(ORG, input)).error).toBe('appointmentChanged')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('desmarcar sem motivo (ou com motivo que não é uuid) não chega ao banco', async () => {
    const base = { action: 'cancel', items: [item(1)] }
    expect((await bulkUpdateAppointments(ORG, base)).error).toBe('reasonRequired')
    expect((await bulkUpdateAppointments(ORG, { ...base, reasonId: 'x' })).error).toBe(
      'reasonInvalid',
    )
    expect(db.rpc).not.toHaveBeenCalled()
    known('reasonRequired')
    known('reasonInvalid')
  })

  it('limite de 1.000 itens: 1.000 passa e 1.001 recusa antes do banco', async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => item(i % 99))
    expect((await bulkUpdateAppointments(ORG, { action: 'delete', items: many(1000) })).ok).toBe(
      true,
    )
    db.rpc.mockClear()
    expect((await bulkUpdateAppointments(ORG, { action: 'delete', items: many(1001) })).error).toBe(
      'tooManyItems',
    )
    expect(db.rpc).not.toHaveBeenCalled()
    known('tooManyItems')
  })

  it.each([
    ['cancel', 'agenda.change_status', { reasonId: REASON }],
    ['delete', 'agenda.delete', {}],
    ['shift', 'agenda.edit', { time: '10:00' }],
  ])('%s exige %s (e só ela)', async (action, key, extra) => {
    grant(
      ...['agenda.view', 'agenda.edit', 'agenda.delete', 'agenda.change_status'].filter(
        (k) => k !== key,
      ),
    )
    expect((await bulkUpdateAppointments(ORG, { action, items: [item(1)], ...extra })).error).toBe(
      'forbidden',
    )
    expect(db.rpc).not.toHaveBeenCalled()
    grant(key)
    expect((await bulkUpdateAppointments(ORG, { action, items: [item(1)], ...extra })).ok).toBe(
      true,
    )
  })

  it.each([
    ['bulk_not_scheduled', '23514', 'bulkNotScheduled'],
    ['appointment_changed', '22023', 'appointmentChanged'],
    ['appointment_not_found', '22023', 'appointmentNotFound'],
    ['too_many_items', '22023', 'tooManyItems'],
    ['status_reason_required', '23514', 'reasonRequired'],
    ['charge_already_paid', '23514', 'chargeAlreadyPaid'],
    ['invalid_professional', '23514', 'invalidProfessional'],
    ['room_full', '23514', 'roomFull'],
    ['forbidden', '42501', 'forbidden'],
  ])('erro do banco %s vira a chave %s, com texto nas duas línguas', async (message, code, key) => {
    db.rpc.mockResolvedValue({ data: null, error: { message, code } })
    const input = { action: 'cancel', items: [item(1)], reasonId: REASON }
    expect((await bulkUpdateAppointments(ORG, input)).error).toBe(key)
    known(key)
  })
})

describe('dbKey: códigos novos do 1.42', () => {
  it.each([
    ['bulk_not_scheduled', 'bulkNotScheduled'],
    ['too_many_items', 'tooManyItems'],
    ['service_not_allowed', 'serviceNotAllowed'],
    ['done_service_locked', 'doneServiceLocked'],
  ])('%s -> %s (existe nas duas línguas)', (message, key) => {
    expect(dbKey({ message, code: '23514' }, ORG)).toBe(key)
    known(key)
  })
})

describe('desta e das seguintes: a lista sai da marcação, não da tela', () => {
  beforeEach(() => {
    db.rows = [row(1), row(2), row(3)]
  })

  it('desmarcar: lê as Agendadas da mesma venda a partir da marcação e manda ao banco', async () => {
    const result = await cancelFollowingAppointments(ORG, uid(1), SEEN, {
      reasonId: REASON,
      note: '',
    })
    expect(result).toEqual({ ok: true, error: null })
    const lists = (db.queries as Query[]).filter((q) => q.table === 'appointments')
    expect(lists.length).toBeGreaterThan(0)
    const filters = lists.flatMap((q) => q.filters)
    expect(filters).toEqual(
      expect.arrayContaining([
        ['eq', 'organization_id', ORG],
        ['eq', 'sale_id', SALE],
        ['eq', 'status', 'scheduled'],
        ['gte', 'starts_at', '2027-01-11T10:00:00+00:00'],
      ]),
    )
    expect(db.rpc).toHaveBeenCalledWith(
      'bulk_update_appointments',
      params({
        p_items: [sent(1), sent(2), sent(3)],
        p_action: 'cancel',
        p_reason_id: REASON,
      }),
    )
  })

  it('trocar hora e profissional das seguintes usa a ação shift', async () => {
    const result = await shiftFollowingAppointments(ORG, uid(1), SEEN, {
      time: '16:00',
      professionalId: PRO,
    })
    expect(result).toEqual({ ok: true, error: null })
    expect(db.rpc).toHaveBeenCalledWith(
      'bulk_update_appointments',
      params({
        p_items: [sent(1), sent(2), sent(3)],
        p_action: 'shift',
        p_time: '16:00',
        p_professional: PRO,
      }),
    )
  })

  it('a versão da marcação clicada tem de ser a que a tela viu', async () => {
    const result = await cancelFollowingAppointments(ORG, uid(1), '2027-02-01T09:00:00+00:00', {
      reasonId: REASON,
      note: '',
    })
    expect(result.error).toBe('appointmentChanged')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('marcação sem venda: notInSale; marcação que não está Agendada: bulkNotScheduled', async () => {
    db.rows = [row(1, { sale_id: null })]
    const reason = { reasonId: REASON, note: '' }
    expect((await cancelFollowingAppointments(ORG, uid(1), SEEN, reason)).error).toBe('notInSale')
    db.rows = [row(1, { status: 'done' })]
    expect((await cancelFollowingAppointments(ORG, uid(1), SEEN, reason)).error).toBe(
      'bulkNotScheduled',
    )
    expect(db.rpc).not.toHaveBeenCalled()
    known('notInSale')
  })

  it('marcação que não existe: appointmentNotFound', async () => {
    db.rows = []
    const reason = { reasonId: REASON, note: '' }
    expect((await cancelFollowingAppointments(ORG, uid(1), SEEN, reason)).error).toBe(
      'appointmentNotFound',
    )
  })

  it('motivo obrigatório e permissões de cada ação', async () => {
    expect((await cancelFollowingAppointments(ORG, uid(1), SEEN, { note: '' })).error).toBe(
      'reasonRequired',
    )
    expect((await shiftFollowingAppointments(ORG, uid(1), SEEN, {})).error).toBe('invalidValue')
    grant('agenda.view', 'agenda.edit')
    expect(
      (await cancelFollowingAppointments(ORG, uid(1), SEEN, { reasonId: REASON, note: '' })).error,
    ).toBe('forbidden')
    grant('agenda.view', 'agenda.change_status')
    expect((await shiftFollowingAppointments(ORG, uid(1), SEEN, { time: '10:00' })).error).toBe(
      'forbidden',
    )
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('a janela de confirmação: quantas, e de que dia a que dia no fuso da clínica', async () => {
    db.rows = [
      row(1, { starts_at: '2027-01-15T10:00:00+00:00' }),
      row(2, { starts_at: '2027-06-01T10:00:00+00:00' }),
      // 23:30 UTC em julho já é dia 2 em Lisboa (UTC+1).
      row(3, { starts_at: '2027-07-01T23:30:00+00:00' }),
    ]
    expect(await getFollowingAppointments(ORG, uid(1))).toEqual({
      ok: true,
      error: null,
      count: 3,
      from: '2027-01-15',
      to: '2027-07-02',
    })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('a contagem exige agenda.view; id que não é uuid não chega ao banco', async () => {
    grant('agenda.edit')
    expect((await getFollowingAppointments(ORG, uid(1))).error).toBe('forbidden')
    grant('agenda.view')
    expect((await getFollowingAppointments(ORG, 'x')).error).toBe('appointmentNotFound')
    expect(db.queries).toHaveLength(0)
  })
})

describe('tirar as marcações futuras da venda (1.42-k)', () => {
  beforeEach(() => {
    db.rows = [row(1), row(2)]
  })

  it('exclui, pela função de lote, as Agendadas futuras da venda e diz quantas', async () => {
    expect(await removeSaleFutureAppointments(ORG, SALE)).toEqual({
      ok: true,
      error: null,
      removed: 2,
    })
    const filters = (db.queries as Query[]).flatMap((q) => q.filters)
    expect(filters).toEqual(
      expect.arrayContaining([
        ['eq', 'organization_id', ORG],
        ['eq', 'sale_id', SALE],
        ['eq', 'status', 'scheduled'],
      ]),
    )
    expect(filters.some(([, column]) => column === 'starts_at')).toBe(true)
    expect(db.rpc).toHaveBeenCalledWith(
      'bulk_update_appointments',
      params({ p_items: [sent(1), sent(2)], p_action: 'delete' }),
    )
  })

  it('sem marcação futura: ok, 0 removidas, nada vai ao banco', async () => {
    db.rows = []
    expect(await removeSaleFutureAppointments(ORG, SALE)).toEqual({
      ok: true,
      error: null,
      removed: 0,
    })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('exige agenda.delete e venda com id válido', async () => {
    grant('agenda.view', 'agenda.edit', 'agenda.change_status', 'sales.view')
    expect((await removeSaleFutureAppointments(ORG, SALE)).error).toBe('forbidden')
    grant('agenda.delete')
    expect((await removeSaleFutureAppointments(ORG, 'x')).error).toBe('saleUnavailable')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('o erro do banco (cobrança já paga) volta com a chave certa', async () => {
    db.rpc.mockResolvedValue({
      data: null,
      error: { message: 'charge_already_paid', code: '23514' },
    })
    expect((await removeSaleFutureAppointments(ORG, SALE)).error).toBe('chargeAlreadyPaid')
  })

  it('a contagem da janela é da própria ação (agenda.delete), sem sales.cancel', async () => {
    expect(await getSaleFutureAppointments(ORG, SALE)).toEqual({ ok: true, error: null, count: 2 })
    grant('sales.cancel')
    expect((await getSaleFutureAppointments(ORG, SALE)).error).toBe('forbidden')
  })
})
