// "Mudar desta e das seguintes" (1.42-i): o aviso de quantas marcações ficam em horário ocupado ou
// fechado (aviso, não impede). lib/agenda/bulk-actions.ts, checkFollowingShift.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkFollowingShift } from '@/lib/agenda/bulk-actions'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const uid = (n: number) => `c0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const SALE = 'd0000000-0000-4000-8000-00000000000d'
const PRO = 'f0000000-0000-4000-8000-00000000000f'
const OTHER = 'a0000000-0000-4000-8000-00000000000a'
const SVC = '90000000-0000-4000-8000-000000000009'

const db = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  grants: new Set<string>(),
  load: vi.fn(),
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
vi.mock('@/lib/agenda/slot-context', () => ({ loadSlotContext: db.load }))
vi.mock('@/lib/supabase/server', () => {
  const from = () => {
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) => resolve({ data: db.rows, error: null }),
      maybeSingle: async () => ({ data: db.rows[0] ?? null, error: null }),
    }
    for (const name of ['select', 'order', 'limit', 'eq', 'gte']) chain[name] = () => chain
    return chain
  }
  const client = { from }
  return {
    createAuditedServerClient: async () => client,
    createSupabaseServerClient: async () => client,
  }
})

// Seg, ter e qua de janeiro de 2027, 10:00 a 11:00 (Lisboa = UTC no inverno).
const row = (n: number) => ({
  id: uid(n),
  sale_id: SALE,
  status: 'scheduled',
  starts_at: `2027-01-${String(10 + n).padStart(2, '0')}T10:00:00+00:00`,
  ends_at: `2027-01-${String(10 + n).padStart(2, '0')}T11:00:00+00:00`,
  updated_at: '2027-03-01T09:00:00.123456+00:00',
  service_id: SVC,
  professional_user_id: PRO,
})
const openDays = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  is_open: true,
  opens_at: '08:00',
  closes_at: '18:00',
}))
const context = (existing: unknown[] = []) => ({
  ok: true,
  durationMin: 60,
  context: {
    tz: 'Europe/Lisbon',
    hours: openDays,
    holidays: [],
    existing,
    blocks: [],
    groupServiceIds: new Set<string>(),
  },
})

beforeEach(() => {
  vi.clearAllMocks()
  db.rows = [row(1), row(2), row(3)]
  db.grants = new Set(['agenda.view', 'agenda.edit'])
  db.load.mockResolvedValue(context())
})

describe('checkFollowingShift', () => {
  it('conta só as marcações que caem em horário ocupado de outro atendimento', async () => {
    db.load.mockResolvedValue(
      context([
        {
          startsAt: new Date('2027-01-12T14:30:00Z'),
          endsAt: new Date('2027-01-12T15:30:00Z'),
          professionalId: PRO,
          serviceId: SVC,
          status: 'scheduled',
        },
      ]),
    )
    expect(await checkFollowingShift(ORG, uid(1), { time: '14:00' })).toEqual({
      ok: true,
      error: null,
      busy: 1,
      refused: [],
    })
  })

  it('as próprias marcações do lote não contam como ocupação; manda a lista, o profissional novo e as horas novas', async () => {
    await checkFollowingShift(ORG, uid(1), { professionalId: OTHER, time: '14:00' })
    const args = db.load.mock.calls[0][2]
    expect(args.excludeAppointmentId).toEqual([uid(1), uid(2), uid(3)])
    expect(args.professionalIds).toEqual([OTHER])
    expect(args.starts.map((d: Date) => d.toISOString())).toEqual([
      '2027-01-11T14:00:00.000Z',
      '2027-01-12T14:00:00.000Z',
      '2027-01-13T14:00:00.000Z',
    ])
  })

  it('fora do expediente recusa: devolve as datas (1.48)', async () => {
    expect(await checkFollowingShift(ORG, uid(1), { time: '19:00' })).toMatchObject({
      busy: 0,
      refused: ['2027-01-11', '2027-01-12', '2027-01-13'],
    })
  })

  it('só uma data bloqueada: é ela que volta', async () => {
    const loaded = context()
    loaded.context.blocks = [
      {
        startsAt: new Date('2027-01-12T14:00:00Z'),
        endsAt: new Date('2027-01-12T15:00:00Z'),
        professionalId: PRO,
      },
    ] as never
    db.load.mockResolvedValue(loaded)
    expect((await checkFollowingShift(ORG, uid(1), { time: '14:00' })).refused).toEqual([
      '2027-01-12',
    ])
  })

  it('marcação antiga fora do horário que não muda não é recusada', async () => {
    db.load.mockResolvedValue(context())
    db.rows = [
      { ...row(1), starts_at: '2027-01-11T20:00:00+00:00', ends_at: '2027-01-11T21:00:00+00:00' },
    ]
    expect((await checkFollowingShift(ORG, uid(1), { time: '20:00' })).refused).toEqual([])
  })

  it('exige agenda.edit; entrada inválida não chega ao banco', async () => {
    db.grants = new Set(['agenda.view'])
    expect((await checkFollowingShift(ORG, uid(1), { time: '14:00' })).error).toBe('forbidden')
    db.grants = new Set(['agenda.edit'])
    expect((await checkFollowingShift(ORG, uid(1), {})).error).toBe('invalidValue')
    expect((await checkFollowingShift(ORG, 'x', { time: '14:00' })).error).toBe(
      'appointmentNotFound',
    )
    expect(db.load).not.toHaveBeenCalled()
  })
})
