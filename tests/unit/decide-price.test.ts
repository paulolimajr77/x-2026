// 1.43: quem agenda sem "ver valores" não consulta a tabela de preços (as colunas de preço não são
// mais legíveis pela API): o preço sai nulo e o banco preenche o de tabela (app.appointments_price_guard).
// Quem vê valores lê pela função public.service_price_list.
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { decidePrice } from '@/lib/agenda/action-helpers'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/observability/log-error', () => ({ logError: () => undefined }))
vi.mock('@/lib/supabase/server', () => ({ createAuditedServerClient: async () => ({}) }))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: async () => ({ allowed: false }) }))

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const SERVICE = 'e0000000-0000-4000-8000-00000000000e'

function fakeDb() {
  const calls = { from: [] as string[], rpc: [] as { name: string; args: unknown }[] }
  const client = {
    from: (table: string) => {
      calls.from.push(table)
      throw new Error(`leu a tabela ${table}: a coluna de preço não é legível pela sessão`)
    },
    rpc: async (name: string, args: unknown) => {
      calls.rpc.push({ name, args })
      return {
        data: [
          {
            kind: 'single',
            service_id: SERVICE,
            user_id: null,
            pack_id: null,
            min_qty: null,
            months: null,
            cents: 5000,
          },
        ],
        error: null,
      }
    },
  }
  return { calls, client: client as unknown as SupabaseClient }
}

describe('decidePrice (1.43)', () => {
  it('sem ver valores e sem preço enviado: não consulta preço e devolve nulo', async () => {
    const { calls, client } = fakeDb()
    const decided = await decidePrice(client, ORG, {
      serviceId: SERVICE,
      sent: null,
      note: null,
      seeMoney: false,
    })
    expect(decided).toEqual({ ok: true, value: { price_cents: null, price_note: null } })
    expect(calls.from).toEqual([])
    expect(calls.rpc).toEqual([])
  })

  it('vendo valores: lê o preço de tabela pela função da clínica ativa, nunca pela tabela', async () => {
    const { calls, client } = fakeDb()
    const decided = await decidePrice(client, ORG, {
      serviceId: SERVICE,
      sent: null,
      note: null,
      seeMoney: true,
    })
    expect(decided).toEqual({ ok: true, value: { price_cents: 5000, price_note: null } })
    expect(calls.from).toEqual([])
    expect(calls.rpc).toEqual([{ name: 'service_price_list', args: { p_org: ORG } }])
  })

  it('vendo valores e mandando outro preço sem permissão de alterar: recusa', async () => {
    const { client } = fakeDb()
    const decided = await decidePrice(client, ORG, {
      serviceId: SERVICE,
      sent: 4000,
      note: 'acordo',
      seeMoney: true,
    })
    expect(decided.ok).toBe(false)
  })
})
