// Acesso à fila pelas funções do banco (só service_role). O erro nunca leva o texto do banco.
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { Job } from './types'

export type QueueDb = {
  claim(worker: string, kinds: string[], limit: number): Promise<Job[]>
  complete(id: number): Promise<void>
  fail(id: number, error: string | null, retryInSeconds?: number): Promise<void>
  extend(id: number): Promise<void>
  /** Falso = outra execução do mesmo job já começou a enviar. */
  beginEffect(id: number): Promise<boolean>
  nextDelay(kinds: string[]): Promise<number | null>
}

function check<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw new Error('queue_db_error')
  return res.data
}

export function createQueueDb(client: AppSupabaseClient): QueueDb {
  return {
    async claim(worker, kinds, limit) {
      const rows = check(
        await client.rpc('claim_jobs', { p_worker: worker, p_kinds: kinds, p_limit: limit }),
      )
      return (rows ?? []).map((r) => ({
        id: r.id,
        organizationId: r.organization_id,
        kind: r.kind,
        payload: r.payload,
        attempts: r.attempts,
      }))
    },
    async complete(id) {
      check(await client.rpc('complete_job', { p_id: id }))
    },
    async fail(id, error, retryInSeconds) {
      check(
        await client.rpc('fail_job', {
          p_id: id,
          p_error: error,
          p_retry_in: retryInSeconds ?? null,
        }),
      )
    },
    async extend(id) {
      check(await client.rpc('extend_job_lock', { p_id: id }))
    },
    async beginEffect(id) {
      return check(await client.rpc('begin_job_effect', { p_id: id })) === true
    },
    async nextDelay(kinds) {
      return check(await client.rpc('next_job_delay', { p_kinds: kinds })) ?? null
    },
  }
}
