// 1.41-8: abrir a agenda lê a versão de todas as séries de bloqueio numa consulta só (não uma por
// série), e cada bloqueio leva a versão mais nova da sua série.
import { describe, expect, it } from 'vitest'
import { loadAgenda } from '@/lib/agenda/read'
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
const S1 = 'a0000000-0000-4000-8000-0000000000a1'
const S2 = 'a0000000-0000-4000-8000-0000000000a2'
const S3 = 'a0000000-0000-4000-8000-0000000000a3'

type Row = Record<string, unknown>
type Filter = [op: string, column: string, value: unknown]

const block = (id: string, series: string, updatedAt: string): Row => ({
  id,
  professional_user_id: PRO,
  starts_at: '2027-03-16T12:00:00+00:00',
  ends_at: '2027-03-16T13:00:00+00:00',
  reason: null,
  series_id: series,
  updated_at: updatedAt,
})
// A versão de cada série: a maior updated_at entre as ocorrências, inclusive fora do período.
const SERIES_ROWS: Row[] = [
  { series_id: S1, updated_at: '2027-03-05T10:00:00.000000+00:00' },
  { series_id: S2, updated_at: '2027-03-09T10:00:00.000000+00:00' },
  { series_id: S1, updated_at: '2027-03-01T10:00:00.000000+00:00' },
  { series_id: S3, updated_at: '2027-03-03T10:00:00.000000+00:00' },
  { series_id: S2, updated_at: '2027-03-02T10:00:00.000000+00:00' },
]
const PERIOD_BLOCKS = [
  block('b1', S1, '2027-03-01T10:00:00.000000+00:00'),
  block('b2', S2, '2027-03-02T10:00:00.000000+00:00'),
  block('b3', S3, '2027-03-03T10:00:00.000000+00:00'),
]

function fakeClient(periodBlocks: Row[] = PERIOD_BLOCKS) {
  const queries: { table: string; filters: Filter[] }[] = []
  const from = (table: string) => {
    const query = { table, filters: [] as Filter[] }
    queries.push(query)
    const seriesIds = (): string[] => {
      const found = query.filters.find(([, column]) => column === 'series_id')
      if (!found) return []
      return Array.isArray(found[2]) ? (found[2] as string[]) : [found[2] as string]
    }
    const rows = (): Row[] => {
      if (table !== 'agenda_blocks') return []
      return seriesIds().length > 0
        ? SERIES_ROWS.filter((r) => seriesIds().includes(r.series_id as string))
        : periodBlocks
    }
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null }),
      // Como a consulta antiga: a mais nova da série (ordenada por updated_at, decrescente).
      maybeSingle: async () => ({
        data:
          [...rows()].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0] ??
          null,
        error: null,
      }),
    }
    for (const name of ['select', 'gte', 'gt', 'lt', 'order', 'limit', 'range', 'is', 'neq']) {
      chain[name] = () => chain
    }
    for (const name of ['eq', 'in']) {
      chain[name] = (column: string, value: unknown) => {
        query.filters.push([name, column, value])
        return chain
      }
    }
    return chain
  }
  const rpc = async () => ({ data: [], error: null })
  return { client: { from, rpc } as unknown as AppSupabaseClient, queries }
}

const load = (client: AppSupabaseClient) =>
  loadAgenda(client, {
    org: ORG,
    query: { view: 'week', anchor: '2027-03-15', month: '2027-03' },
    requested: 'week',
    today: '2027-03-15',
    viewer: { scope: 'team', userId: PRO },
    names: {
      holiday: (key) => key,
      customHoliday: 'Feriado',
      patient: 'Paciente',
      professional: 'Profissional',
      service: 'Serviço',
    },
  })

describe('loadAgenda: versão das séries de bloqueio', () => {
  it('3 séries à vista: uma consulta só para as versões', async () => {
    const { client, queries } = fakeClient()
    await load(client)
    const bySeries = queries.filter(
      (q) => q.table === 'agenda_blocks' && q.filters.some(([, column]) => column === 'series_id'),
    )
    expect(bySeries).toHaveLength(1)
    // Presa à clínica ativa, como todas as leituras.
    expect(bySeries[0].filters).toContainEqual(['eq', 'organization_id', ORG.id])
  })

  it('cada bloqueio leva a maior updated_at da sua série', async () => {
    const { client } = fakeClient()
    const data = await load(client)
    const versions = Object.fromEntries(data.blocks.map((b) => [b.id, b.seriesUpdatedAt]))
    expect(versions).toEqual({
      b1: '2027-03-05T10:00:00.000000+00:00',
      b2: '2027-03-09T10:00:00.000000+00:00',
      b3: '2027-03-03T10:00:00.000000+00:00',
    })
  })

  it('sem bloqueio em série: nenhuma consulta de versão', async () => {
    const { client, queries } = fakeClient([])
    await load(client)
    expect(
      queries.filter((q) => q.filters.some(([, column]) => column === 'series_id')),
    ).toHaveLength(0)
  })
})
