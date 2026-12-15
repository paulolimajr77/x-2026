// SÓ SERVIDOR. O que a tela de Conhecimento mostra: a lista de materiais e os contadores, com a
// sessão da pessoa (a RLS e o banco conferem de novo). Data no fuso da clínica, por lib/dates.ts.
import 'server-only'
import { formatInstant } from '@/lib/dates'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { ActiveOrg } from '@/lib/tenancy/active-org'

export type MaterialStatus = 'pending' | 'indexing' | 'ready' | 'failed' | 'no_key' | 'archived'

export type MaterialRow = {
  id: string
  name: string
  kind: 'text' | 'file'
  fileName: string | null
  fileExt: string
  fileSize: number
  status: MaterialStatus
  errorCode: string | null
  /** "12/12, 09:10" no fuso da clínica. */
  updatedLabel: string
  /** Nome de quem mexeu por último; nulo se a pessoa saiu da clínica. */
  updatedBy: string | null
}

export type MaterialCounts = { ready: number; pending: number; failed: number }

export type KnowledgeScreen = {
  rows: MaterialRow[]
  counts: MaterialCounts
  /** Só é exato quando não há material ativo: aí decide entre a tela de começo e as abas. */
  hasArchived: boolean
}

export async function readKnowledge(
  db: AppSupabaseClient,
  org: Pick<ActiveOrg, 'id' | 'locale' | 'timezone'>,
  archived: boolean,
): Promise<KnowledgeScreen> {
  const [list, counts, authors, directory] = await Promise.all([
    db.rpc('knowledge_list', { p_org: org.id, p_archived: archived }),
    db.rpc('knowledge_counts', { p_org: org.id }),
    // `knowledge_list` não devolve quem: pela RLS da tabela.
    db.from('knowledge_sources').select('id, updated_by').eq('organization_id', org.id),
    db.rpc('org_directory', { p_org: org.id }),
  ])
  const steps = { knowledge_list: list, knowledge_counts: counts, updated_by: authors }
  for (const [step, result] of Object.entries(steps)) {
    if (result.error)
      throw new Error(`Conhecimento: falha ao ler (${step}): ${result.error.message}`)
  }
  if (!list.data || !counts.data) throw new Error('Conhecimento: falha ao ler: sem dados')
  const names = new Map((directory.data ?? []).map((p) => [p.user_id, p.display_name]))
  const by = new Map((authors.data ?? []).map((a) => [a.id, a.updated_by]))
  const total = counts.data[0] ?? { ready: 0, pending: 0, failed: 0 }
  // Clínica que arquivou tudo continua vendo as abas (senão não teria como restaurar).
  let hasArchived = archived && list.data.length > 0
  if (!archived && total.ready + total.pending + total.failed === 0) {
    const old = await db.rpc('knowledge_list', { p_org: org.id, p_archived: true })
    if (old.error)
      throw new Error(`Conhecimento: falha ao ler (knowledge_list): ${old.error.message}`)
    hasArchived = (old.data?.length ?? 0) > 0
  }
  return {
    hasArchived,
    counts: { ready: total.ready, pending: total.pending, failed: total.failed },
    rows: list.data.map((row) => {
      const author = by.get(row.id)
      return {
        id: row.id,
        name: row.name,
        kind: row.kind as MaterialRow['kind'],
        fileName: row.file_name,
        fileExt: row.file_ext,
        fileSize: row.file_size,
        // Os textos do banco são os dos checks.
        status: row.status as MaterialStatus,
        errorCode: row.error_code,
        updatedLabel: formatInstant(row.updated_at, org.locale, org.timezone, 'dayMonthTime'),
        updatedBy: author ? (names.get(author) ?? null) : null,
      }
    }),
  }
}
