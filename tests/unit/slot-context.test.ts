// 1.41-2: os avisos de "profissional ocupado" leem TODOS os atendimentos em volta do horário, em
// páginas e em ordem estável; o servidor devolve no máximo 1000 linhas por pedido.
import { describe, expect, it } from 'vitest'
import { loadSlotContext } from '@/lib/agenda/slot-context'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import type { AppSupabaseClient } from '@/lib/supabase/types'

const ORG: ActiveOrg = {
  id: 'b0000000-0000-4000-8000-00000000000b',
  name: 'Clínica B',
  country: 'PT',
  currency: 'EUR',
  locale: 'pt-PT',
  timezone: 'Europe/Lisbon',
}
const PRO = 'c0000000-0000-4000-8000-00000000000c'
const SERVER_CAP = 1000

type Row = Record<string, unknown>

/** Cliente de mentira: cada pedido devolve no máximo SERVER_CAP linhas, como o servidor. */
function fakeClient(appointments: Row[]) {
  const orders: string[] = []
  const from = (table: string) => {
    let page: [number, number] = [0, SERVER_CAP - 1]
    const rows = (): Row[] => {
      if (table === 'appointments') return appointments.slice(page[0], page[1] + 1)
      if (table === 'services') return [{ duration_min: 30, is_group_class: false }]
      return []
    }
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null }),
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      limit: (n: number) => {
        page = [0, Math.min(n, SERVER_CAP) - 1]
        return chain
      },
      range: (first: number, last: number) => {
        page = [first, Math.min(last, first + SERVER_CAP - 1)]
        return chain
      },
      order: (column: string) => {
        if (table === 'appointments') orders.push(column)
        return chain
      },
    }
    for (const name of ['select', 'eq', 'neq', 'in', 'gte', 'gt', 'lt']) chain[name] = () => chain
    return chain
  }
  return { client: { from } as unknown as AppSupabaseClient, orders }
}

const MINUTE = 60_000
const BASE = Date.parse('2027-03-15T00:00:00Z')
const appointment = (i: number): Row => ({
  starts_at: new Date(BASE + i * MINUTE).toISOString(),
  ends_at: new Date(BASE + (i + 1) * MINUTE).toISOString(),
  professional_user_id: PRO,
  service_id: 's',
  status: 'scheduled',
})

describe('loadSlotContext: atendimentos em volta do horário', () => {
  it('lê além dos primeiros mil: o 1.200º atendimento também entra no contexto', async () => {
    const { client } = fakeClient(Array.from({ length: 1500 }, (_, i) => appointment(i)))
    const loaded = await loadSlotContext(client, ORG, {
      serviceId: 's',
      professionalIds: [PRO],
      starts: [new Date(BASE + 600 * MINUTE)],
    })
    expect(loaded.ok).toBe(true)
    if (!loaded.ok) return
    const starts = loaded.context.existing.map((a) => a.startsAt.getTime())
    expect(starts).toHaveLength(1500)
    expect(starts).toContain(BASE + 1199 * MINUTE)
  })

  it('pede os atendimentos em ordem estável (início e id), para as páginas não se repetirem', async () => {
    const { client, orders } = fakeClient([appointment(0)])
    await loadSlotContext(client, ORG, {
      serviceId: 's',
      professionalIds: [PRO],
      starts: [new Date(BASE)],
    })
    expect(orders).toEqual(['starts_at', 'id'])
  })
})
