// Acesso à fila pelas funções do banco (só service_role). O erro nunca leva o texto do banco.
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { Job, Lease } from './types'

export type QueueDb = {
  claim(worker: string, kinds: string[], limit: number): Promise<Job[]>
  complete(lease: Lease): Promise<void>
  fail(
    lease: Lease,
    error: string | null,
    retryInSeconds?: number,
    extra?: { terminal?: boolean; waitReason?: string },
  ): Promise<void>
  /** Falso = o job já não é desta aquisição. */
  extend(lease: Lease): Promise<boolean>
  /** Falso = outra execução do mesmo job já começou a enviar. */
  beginEffect(id: number): Promise<boolean>
  nextDelay(kinds: string[]): Promise<number | null>
}

const mark = (l: Lease) => ({ p_id: l.id, p_worker: l.worker, p_claimed_at: l.claimedAt })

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
        claimedAt: r.claimed_at,
        createdAt: r.created_at,
      }))
    },
    async complete(lease) {
      check(await client.rpc('complete_job', mark(lease)))
    },
    async fail(lease, error, retryInSeconds, extra) {
      check(
        await client.rpc('fail_job', {
          ...mark(lease),
          p_error: error,
          p_retry_in: retryInSeconds ?? null,
          p_terminal: extra?.terminal,
          p_wait_reason: extra?.waitReason,
        }),
      )
    },
    async extend(lease) {
      return check(await client.rpc('extend_job_lock', mark(lease))) === true
    },
    async beginEffect(id) {
      return check(await client.rpc('begin_job_effect', { p_id: id })) === true
    },
    async nextDelay(kinds) {
      return check(await client.rpc('next_job_delay', { p_kinds: kinds })) ?? null
    },
  }
}
