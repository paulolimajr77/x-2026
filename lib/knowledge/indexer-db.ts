// SÓ SERVIDOR. A ponte do indexador com as funções do banco da 2.12a (service_role). A clínica é
// SEMPRE a da linha do job: cada chamada a leva, e o banco confere de novo.
import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { KnowledgeIndexDb } from './indexer'

function check<T>(name: string, res: { data: T; error: { code?: string } | null }): T {
  if (res.error) throw new Error(`${name} falhou: ${res.error.code}`)
  return res.data
}

/** As funções que devolvem valor: resposta vazia também é falha. */
function required<T>(
  name: string,
  res: { data: T; error: { code?: string } | null },
): NonNullable<T> {
  const data = check(name, res)
  if (data === null || data === undefined) throw new Error(`${name} falhou: sem resposta`)
  return data
}

export function createKnowledgeIndexDb(client: AppSupabaseClient): KnowledgeIndexDb {
  return {
    async loadSource(organizationId, sourceId) {
      const res = await client
        .from('knowledge_sources')
        .select('id, status, archived_at, blob_path, file_ext, content_hash, active_version_id')
        .eq('organization_id', organizationId)
        .eq('id', sourceId)
        .maybeSingle()
      const row = check('knowledge_sources', res)
      return row
        ? {
            id: row.id,
            status: row.status,
            archived: row.archived_at !== null,
            blobPath: row.blob_path,
            fileExt: row.file_ext,
            contentHash: row.content_hash,
            activeVersionId: row.active_version_id,
          }
        : null
    },

    async beginVersion(organizationId, sourceId, model) {
      return required(
        'knowledge_begin_version',
        await client.rpc('knowledge_begin_version', {
          p_org: organizationId,
          p_source: sourceId,
          p_model: model,
        }),
      )
    },

    async insertChunks(organizationId, versionId, chunks) {
      return required(
        'knowledge_insert_chunks',
        await client.rpc('knowledge_insert_chunks', {
          p_org: organizationId,
          p_version: versionId,
          p_chunks: chunks,
        }),
      )
    },

    async finishVersion(organizationId, versionId, expected, contentHash, blobPath) {
      return required(
        'knowledge_finish_version',
        await client.rpc('knowledge_finish_version', {
          p_org: organizationId,
          p_version: versionId,
          p_expected: expected,
          p_content_hash: contentHash,
          p_blob_path: blobPath,
        }),
      )
    },

    async markSource(organizationId, sourceId, status, errorCode, retryIn) {
      const res = await client.rpc('knowledge_mark_source', {
        p_org: organizationId,
        p_source: sourceId,
        p_status: status,
        ...(errorCode ? { p_error_code: errorCode } : {}),
        ...(retryIn ? { p_retry_in: retryIn } : {}),
      })
      // Material apagado no meio da leitura: não há o que marcar (falhar só faria a fila repetir).
      if (res.error?.code === 'P0001' && res.error.message === 'not_found') return
      check('knowledge_mark_source', res)
    },
  }
}
