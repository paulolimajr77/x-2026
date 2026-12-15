// Job kb_index: lê o arquivo de um material e o transforma em trechos buscáveis (2.12b). O payload é
// só o id do material; a clínica é a da linha do job.
import { z } from 'zod'
import { indexSource, type IndexerDeps } from '@/lib/knowledge/indexer'
import { logError } from '@/lib/observability/log-error'
import type { JobHandler } from '@/lib/queue/types'

const payload = z.strictObject({ source_id: z.uuid() })

export function createKbIndexHandler(deps: IndexerDeps): JobHandler<z.infer<typeof payload>> {
  return {
    kind: 'kb_index',
    payload,
    async run(job) {
      const { organizationId: org } = job
      const sourceId = job.payload.source_id
      try {
        const result = await indexSource(deps, { organizationId: org, sourceId })
        // Storage fora do ar: o material não tem culpa, o job tenta de novo.
        if (result.outcome === 'retry') {
          return { ok: false, error: result.reason, retryInSeconds: 300 }
        }
        return { ok: true }
      } catch (error) {
        // Falha do banco ou bug: o worker não cai e o material não fica preso em "indexando".
        logError(error, { orgId: org })
        try {
          await deps.db.markSource(org, sourceId, 'failed', 'internal_error')
          return { ok: true }
        } catch {
          return { ok: false, error: 'worker_db_error', retryInSeconds: 60 }
        }
      }
    },
  }
}
