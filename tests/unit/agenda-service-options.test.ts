// Serviço da marcação avulsa (1.42-l): a lista mostra os vendidos avulsos e os que o paciente tem em
// pacote/plano ativo com saldo; nunca um serviço só de pacote/plano que ele não tem. O servidor confere
// a mesma regra (service_not_allowed). Contrato: docs/agentes/contrato-1.42b.md.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { updateAppointment } from '@/lib/agenda/edit-actions'
import { INITIAL_APPOINTMENT_STATE } from '@/lib/agenda/schema'
import { pickableServices } from '@/lib/agenda/service-options'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'
const CURRENT = 'c1000000-0000-4000-8000-00000000000c'
const PACK_ONLY = 'd0000000-0000-4000-8000-00000000000d'
const SALE = 'e0000000-0000-4000-8000-00000000000e'
const SEEN = '2027-03-01T09:00:00.123456+00:00'

describe('pickableServices', () => {
  const services = [
    { id: 'solo', name: 'Avulso', sellsSingle: true },
    { id: 'pack', name: 'Só pacote', sellsSingle: false },
    { id: 'held', name: 'Só plano, que o paciente tem', sellsSingle: false },
  ]

  it('avulsos sempre; só de pacote/plano apenas os que o paciente tem com saldo', () => {
    expect(pickableServices(services, new Set(['held'])).map((s) => s.id)).toEqual(['solo', 'held'])
  })

  it('paciente sem nada: só os avulsos', () => {
    expect(pickableServices(services, new Set()).map((s) => s.id)).toEqual(['solo'])
  })

  it('o serviço que o paciente tem, mas que também é avulso, aparece uma vez só', () => {
    expect(pickableServices(services, new Set(['solo'])).map((s) => s.id)).toEqual(['solo'])
  })
})

type Query = { table: string; filters: [string, string, unknown][] }
const db = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  queries: [] as unknown[],
  written: [] as unknown[],
  rpc: vi.fn(),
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
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))
vi.mock('@/lib/supabase/server', () => {
  const from = (table: string) => {
    const query: Query = { table, filters: [] }
    db.queries.push(query)
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) =>
        resolve({ data: db.rows[table] ?? [], error: null }),
      maybeSingle: async () => ({ data: (db.rows[table] ?? [])[0] ?? null, error: null }),
      update: (values: unknown) => {
        db.written.push(values)
        return chain
      },
    }
    for (const name of ['select', 'order', 'limit', 'is', 'gt', 'gte', 'lt', 'lte']) {
      chain[name] = () => chain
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
  }
})

const balance = (remaining: number, unscheduled: number) => ({
  data: [
    { sale_id: SALE, consumed: 0, scheduled: remaining - unscheduled, remaining, unscheduled },
  ],
  error: null,
})
const edit = (serviceId: string, charge = 'single') => {
  const data = new FormData()
  const values = {
    updated_at: SEEN,
    service_id: serviceId,
    charge,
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
  }
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return updateAppointment(ORG, ID, INITIAL_APPOINTMENT_STATE, data)
}

beforeEach(() => {
  vi.clearAllMocks()
  db.queries = []
  db.written = []
  db.rows = {
    appointments: [
      {
        id: ID,
        patient_id: ID,
        service_id: CURRENT,
        professional_user_id: ID,
        starts_at: '2027-03-15T10:00:00+00:00',
        duration_min: 60,
        status: 'scheduled',
        charge_kind: 'single',
        sale_id: null,
        updated_at: SEEN,
      },
    ],
    services: [{ id: PACK_ONLY, sells_single: false, single_price_cents: 5000 }],
    sales: [],
  }
  db.rpc.mockResolvedValue({ data: [], error: null })
})

describe('updateAppointment: avulsa trocando de serviço (service_not_allowed)', () => {
  it('serviço só de pacote/plano que o paciente não tem: recusado no campo, nada gravado', async () => {
    const result = await edit(PACK_ONLY)
    expect(result).toMatchObject({ ok: false, fieldErrors: { service: 'serviceNotAllowed' } })
    expect(db.written).toHaveLength(0)
    for (const messages of [ptBR, ptPT]) {
      expect(messages.agenda.schedule.errors).toHaveProperty('serviceNotAllowed')
    }
  })

  it('o paciente tem o serviço em plano com saldo: passa', async () => {
    db.rows.sales = [{ id: SALE, service_id: PACK_ONLY }]
    db.rpc.mockResolvedValue(balance(8, 5))
    expect((await edit(PACK_ONLY)).fieldErrors).not.toHaveProperty('service')
  })

  it('a venda existe mas o saldo acabou (nada a marcar): recusado', async () => {
    db.rows.sales = [{ id: SALE, service_id: PACK_ONLY }]
    db.rpc.mockResolvedValue(balance(0, 0))
    expect((await edit(PACK_ONLY)).fieldErrors).toMatchObject({ service: 'serviceNotAllowed' })
    expect(db.written).toHaveLength(0)
  })

  it('serviço vendido avulso passa sem consultar vendas', async () => {
    db.rows.services = [{ id: PACK_ONLY, sells_single: true, single_price_cents: 5000 }]
    expect((await edit(PACK_ONLY)).fieldErrors).not.toHaveProperty('service')
  })

  it('manter o serviço que a marcação já tem não é conferido de novo', async () => {
    db.rows.services = [{ id: CURRENT, sells_single: false, single_price_cents: 5000 }]
    expect((await edit(CURRENT)).fieldErrors).not.toHaveProperty('service')
  })
})

describe('updateAppointment: marcação de pacote virando avulsa (service_not_allowed)', () => {
  const fromPackage = (serviceId: string) => {
    db.rows.appointments[0] = {
      ...db.rows.appointments[0],
      service_id: serviceId,
      charge_kind: 'package',
      sale_id: SALE,
    }
  }

  it('troca serviço e cobrança para avulsa, serviço só de pacote sem saldo: recusado, nada gravado', async () => {
    fromPackage(CURRENT)
    const result = await edit(PACK_ONLY)
    expect(result).toMatchObject({ ok: false, fieldErrors: { service: 'serviceNotAllowed' } })
    expect(db.written).toHaveLength(0)
  })

  it('"Tirar do pacote" mantendo o mesmo serviço só de pacote: passa (o paciente o tem pela venda de origem)', async () => {
    fromPackage(PACK_ONLY)
    expect((await edit(PACK_ONLY)).fieldErrors).not.toHaveProperty('service')
  })

  it('tira do pacote mantendo o serviço, e o paciente tem venda com saldo: passa', async () => {
    fromPackage(PACK_ONLY)
    db.rows.sales = [{ id: SALE, service_id: PACK_ONLY }]
    db.rpc.mockResolvedValue(balance(8, 5))
    expect((await edit(PACK_ONLY)).fieldErrors).not.toHaveProperty('service')
  })

  it('troca para serviço vendido avulso: passa', async () => {
    fromPackage(CURRENT)
    db.rows.services = [{ id: PACK_ONLY, sells_single: true, single_price_cents: 5000 }]
    expect((await edit(PACK_ONLY)).fieldErrors).not.toHaveProperty('service')
  })

  it('troca de serviço mantendo a cobrança do pacote não cai nesta regra', async () => {
    fromPackage(CURRENT)
    expect((await edit(PACK_ONLY, 'keep')).fieldErrors).not.toHaveProperty('service')
  })
})
