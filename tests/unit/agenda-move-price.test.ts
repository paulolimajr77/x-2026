// 1.41-1: trocar o profissional (arrastando ou no editar) NÃO mexe no preço do avulso nem na
// justificativa. O preço só muda com o serviço ou a cobrança, ou com a permissão e a justificativa.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { moveAppointment, updateAppointment, type MoveInput } from '@/lib/agenda/edit-actions'
import { INITIAL_APPOINTMENT_STATE } from '@/lib/agenda/schema'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'
const OTHER = 'e0000000-0000-4000-8000-00000000000e'
const SEEN = '2027-03-01T09:00:00.123456+00:00'

const db = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  updates: [] as Record<string, unknown>[],
  read: new Set<string>(),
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
      maybeSingle: async () => {
        db.read.add(table)
        return { data: (db.rows[table] ?? [])[0] ?? null, error: null }
      },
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
  // Preço de tabela só sai pela função service_price_list (1.43), nunca da coluna de services.
  const rpc = vi.fn(async (name: string) => {
    db.read.add(name)
    return {
      data: name === 'service_price_list' ? (db.rows.service_price_list ?? []) : null,
      error: null,
    }
  })
  const client = { from, rpc }
  return {
    createAuditedServerClient: async () => client,
    createSupabaseServerClient: async () => client,
    getSessionUser: async () => ({ id: 'c0000000-0000-4000-8000-00000000000c' }),
  }
})

// Segunda-feira, 15/03/2027, 10:00 em Lisboa: avulso de 50 € (tabela 80 €) com justificativa.
const appointment = {
  id: ID,
  service_id: ID,
  room_id: null,
  professional_user_id: ID,
  starts_at: '2027-03-15T10:00:00+00:00',
  duration_min: 60,
  status: 'scheduled',
  charge_kind: 'single',
  sale_id: null,
  updated_at: SEEN,
}

beforeEach(() => {
  db.updates = []
  db.read = new Set()
  db.rows = {
    appointments: [appointment],
    services: [
      {
        id: ID,
        duration_min: 60,
        is_group_class: false,
        sells_single: true,
      },
    ],
    service_price_list: [
      { kind: 'single', service_id: ID, cents: 8000 },
      { kind: 'single', service_id: OTHER, cents: 8000 },
    ],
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
    confirm_issues: '1',
    ...extra,
  }
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return updateAppointment(ORG, ID, INITIAL_APPOINTMENT_STATE, data)
}

describe('arrastar (moveAppointment)', () => {
  it('avulso para outro profissional: grava só o profissional; preço e justificativa ficam', async () => {
    expect((await move({ professionalId: OTHER })).ok).toBe(true)
    expect(db.updates).toEqual([{ professional_user_id: OTHER }])
    // Nem lê a tabela de preços: não há o que recalcular.
    expect(db.read.has('services')).toBe(false)
    expect(db.read.has('service_price_list')).toBe(false)
  })

  it('avulso mudando só o horário: o preço também não é tocado', async () => {
    expect((await move({ time: '11:00' })).ok).toBe(true)
    expect(db.updates).toEqual([{ starts_at: '2027-03-15T11:00:00.000Z' }])
    expect(db.read.has('services')).toBe(false)
    expect(db.read.has('service_price_list')).toBe(false)
  })

  it('avulso num serviço sem preço de tabela também pode trocar de profissional', async () => {
    db.rows.service_price_list = [{ kind: 'single', service_id: ID, cents: null }]
    expect((await move({ professionalId: OTHER })).ok).toBe(true)
    expect(db.updates).toEqual([{ professional_user_id: OTHER }])
  })
})

describe('editar (updateAppointment)', () => {
  it('outro profissional, mesmo serviço, preço vazio: preço e justificativa ficam (fora do update)', async () => {
    expect((await edit({ professional_id: OTHER })).ok).toBe(true)
    expect(db.updates).toHaveLength(1)
    expect(db.updates[0]).toMatchObject({ professional_user_id: OTHER, charge_kind: 'single' })
    expect(db.updates[0]).not.toHaveProperty('price_cents')
    expect(db.updates[0]).not.toHaveProperty('price_note')
  })

  it('serviço trocado: o preço volta à tabela do serviço novo, sem justificativa', async () => {
    expect((await edit({ service_id: OTHER })).ok).toBe(true)
    expect(db.updates[0]).toMatchObject({ service_id: OTHER, price_cents: 8000, price_note: null })
  })
})
