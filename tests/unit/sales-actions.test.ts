// cancelSale: o motivo é validado antes de chegar ao banco.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as sales from '@/lib/sales/actions'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const SALE = 'c0000000-0000-4000-8000-00000000000c'

const spies = vi.hoisted(() => ({ rpc: vi.fn(async () => ({ error: null })) }))
vi.mock('@/lib/tenancy/active-org', () => ({
  getActiveOrg: async () => ({
    id: 'b0000000-0000-4000-8000-00000000000b',
    country: 'PT',
    currency: 'EUR',
    locale: 'pt-PT',
    timezone: 'Europe/Lisbon',
  }),
}))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: async () => ({ allowed: true }) }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({ rpc: spies.rpc }),
  createSupabaseServerClient: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: vi.fn(), headers: vi.fn() }))

beforeEach(() => spies.rpc.mockClear())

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
