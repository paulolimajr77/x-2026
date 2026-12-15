// Job kb_index: lê o arquivo de um material e o transforma em trechos buscáveis (2.12b). O payload é
// só o id do material; a clínica é a da linha do job.
import { z } from 'zod'
import { indexSource, type IndexerDeps } from '@/lib/knowledge/indexer'
import { logError } from '@/lib/observability/log-error'
import { deveEsperarSaldo } from '@/lib/queue/espera-de-saldo'
import type { JobHandler, JobResult } from '@/lib/queue/types'

const payload = z.strictObject({ source_id: z.uuid() })

// A fila desiste na 5.ª tentativa (`max_attempts` padrão) e só avisa quem sabe: o material não pode
// ficar para sempre em "indexando" ou "pendente", então a última tentativa marca falha.
// shortcut: não cobre a 5.ª tentativa que morre por trava vencida (o reaper mata sem o handler) nem
// muda se o `max_attempts` mudar; upgrade: passar `maxAttempts` no contexto e varrer materiais presos.
const LAST_ATTEMPT = 5

export function createKbIndexHandler(deps: IndexerDeps): JobHandler<z.infer<typeof payload>> {
  return {
    kind: 'kb_index',
    payload,
    async run(job) {
      const { organizationId: org } = job
      const sourceId = job.payload.source_id
      const last = (job.attempts ?? 1) >= LAST_ATTEMPT
      // Sem mais tentativas: o material vira falha com código estável (a tela deixa reindexar).
      const giveUp = async (error: string): Promise<JobResult> => {
        if (!last) return { ok: false, error, retryInSeconds: error === 'worker_error' ? 60 : 300 }
        try {
          await deps.db.markSource(org, sourceId, 'failed', 'retries_exhausted')
          return { ok: true }
        } catch (markError) {
          logError(markError, { orgId: org })
          return { ok: false, error }
        }
      }
      try {
        const result = await indexSource(deps, { organizationId: org, sourceId })
        // Storage ou provedor fora do ar: o material não tem culpa, o job tenta de novo.
        // Sem saldo dentro do teto: não é a última tentativa, o laço devolve sem gastar nenhuma.
        if (result.outcome === 'retry' && deveEsperarSaldo(job, result.reason)) {
          return { ok: false, error: result.reason }
        }
        if (result.outcome === 'retry') return giveUp(result.reason)
        return { ok: true }
      } catch (error) {
        // Banco ou rede fora do ar: o material não é marcado enquanto houver tentativa.
        logError(error, { orgId: org })
        return giveUp('worker_error')
      }
    },
  }
}
