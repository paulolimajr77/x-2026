// Banco falso só da tabela knowledge_sources (leitura do worker): filtra por igualdade como o
// PostgREST e guarda os filtros pedidos, para os testes provarem o `organization_id`.
import type { AppSupabaseClient } from '@/lib/supabase/types'

export type SourceRow = {
  id: string
  organization_id: string
  name: string
  kind: string
  file_ext: string
  status: string
  blob_path: string
  content_hash: string | null
  active_version_id: string | null
  updated_at: string
}

export function sourceRow(partial: Partial<SourceRow> & { id: string }): SourceRow {
  return {
    organization_id: 'aaaaaaaa-0000-4000-8000-000000000001',
    name: 'Material',
    kind: 'file',
    file_ext: 'md',
    status: 'ready',
    blob_path: `aaaaaaaa-0000-4000-8000-000000000001/${partial.id}.md`,
    content_hash: null,
    active_version_id: null,
    updated_at: '2026-12-15T10:00:00.000Z',
    ...partial,
  }
}

export function sourcesDb(rows: SourceRow[], options: { error?: boolean } = {}) {
  const filters: Record<string, unknown>[] = []
  let queries = 0
  const from = (table: string) => {
    if (table !== 'knowledge_sources') throw new Error(`tabela inesperada: ${table}`)
    const eq: [string, unknown][] = []
    let ids: string[] | null = null
    const orderBy: string[] = []
    const run = () => {
      queries += 1
      filters.push({ ...Object.fromEntries(eq), ...(ids ? { in_ids: ids } : {}) })
      if (options.error) return { data: null, error: { code: 'XX000' } }
      const matched = rows.filter(
        (row) =>
          eq.every(([column, value]) => (row as Record<string, unknown>)[column] === value) &&
          (!ids || ids.includes(row.id)),
      )
      const key = (row: SourceRow, column: string) =>
        String((row as Record<string, unknown>)[column])
      matched.sort((a, b) => {
        for (const column of orderBy) {
          const [x, y] = [key(a, column), key(b, column)]
          if (x !== y) return x < y ? -1 : 1
        }
        return 0
      })
      return { data: matched, error: null }
    }
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        eq.push([column, value])
        return query
      },
      in: (_column: string, values: string[]) => {
        ids = values
        return query
      },
      order: (column: string) => {
        orderBy.push(column)
        return query
      },
      limit: () => query,
      maybeSingle: async () => {
        const { data, error } = run()
        return { data: data?.[0] ?? null, error }
      },
      then: (resolve: (value: ReturnType<typeof run>) => unknown) => resolve(run()),
    }
    return query
  }
  return {
    client: { from } as unknown as AppSupabaseClient,
    filters,
    queries: () => queries,
  }
}
