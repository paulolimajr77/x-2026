// 1.44: atendimento Realizado não se arrasta (mover levaria o vencimento da cobrança junto).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { moveAppointment, type MoveInput } from '@/lib/agenda/edit-actions'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'
const OTHER = 'e0000000-0000-4000-8000-00000000000e'
const ROOM = 'd0000000-0000-4000-8000-00000000000d'
const SEEN = '2027-03-01T09:00:00.123456+00:00'

const db = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  updates: [] as Record<string, unknown>[],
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
vi.mock('@/lib/auth/guards', () => ({ checkPermission: async () => ({ allowed: true }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))
vi.mock('@/lib/supabase/server', () => {
  const from = (table: string) => {
    let writing = false
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) =>
        resolve(
          writing
            ? { data: [{ id: ID }], error: null }
            : { data: db.rows[table] ?? [], error: null },
        ),
      maybeSingle: async () => ({ data: (db.rows[table] ?? [])[0] ?? null, error: null }),
      update: (values: Record<string, unknown>) => {
        writing = true
        db.updates.push(values)
        return chain
      },
    }
    for (const name of [
      'select',
      'eq',
      'neq',
      'in',
      'gte',
      'gt',
      'lt',
      'order',
      'is',
      'limit',
      'range',
    ]) {
      chain[name] = () => chain
    }
    return chain
  }
  const client = { from, rpc: vi.fn() }
  return {
    createAuditedServerClient: async () => client,
    createSupabaseServerClient: async () => client,
    getSessionUser: async () => ({ id: 'c0000000-0000-4000-8000-00000000000c' }),
  }
})

// Segunda-feira, 15/03/2027, 10:00 em Lisboa.
const appointment = {
  id: ID,
  service_id: ID,
  room_id: null,
  professional_user_id: ID,
  starts_at: '2027-03-15T10:00:00+00:00',
  duration_min: 60,
  status: 'done',
  charge_kind: 'single',
  sale_id: null,
  updated_at: SEEN,
}

beforeEach(() => {
  db.updates = []
  db.rows = {
    appointments: [appointment],
    services: [{ id: ID, single_price_cents: 8000, duration_min: 60, is_group_class: false }],
  }
})

const move = (extra: Partial<MoveInput> = {}) =>
  moveAppointment(ORG, ID, {
    date: '2027-03-15',
    time: '10:00',
    professionalId: null,
    roomId: null,
    seenUpdatedAt: SEEN,
    confirmIssues: true,
    ...extra,
  })

describe('arrastar atendimento Realizado (1.44)', () => {
  it('outra data ou hora: recusa e não grava nada', async () => {
    const result = await move({ date: '2027-03-25' })
    expect(result).toMatchObject({ ok: false, error: 'doneNotMovable' })
    expect(db.updates).toEqual([])
  })

  it('só trocando de profissional: recusa e não grava', async () => {
    expect(await move({ professionalId: OTHER })).toMatchObject({
      ok: false,
      error: 'doneNotMovable',
    })
    expect(db.updates).toEqual([])
  })

  it('só trocando de sala: recusa e não grava', async () => {
    expect(await move({ roomId: ROOM })).toMatchObject({ ok: false, error: 'doneNotMovable' })
    expect(db.updates).toEqual([])
  })

  it('sem mudança nenhuma: segue ok, nada a gravar', async () => {
    expect(await move()).toEqual({ ok: true, error: null, issues: [] })
    expect(db.updates).toEqual([])
  })

  it('Agendado com data nova continua movendo (controle)', async () => {
    db.rows.appointments = [{ ...appointment, status: 'scheduled' }]
    expect((await move({ date: '2027-03-25' })).ok).toBe(true)
    expect(db.updates).toEqual([{ starts_at: '2027-03-25T10:00:00.000Z' }])
  })
})
