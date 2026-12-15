// Tipos da fila (2.8). Puro.
import type { z } from 'zod'

export type Job = {
  id: number
  /** A clínica é SEMPRE a da linha do job, nunca a do payload. */
  organizationId: string
  kind: string
  payload: unknown
  attempts: number
}

/** `error: null` = adiamento (ritmo, horário): a tentativa não conta. */
export type JobResult = { ok: true } | { ok: false; error: string | null; retryInSeconds?: number }

export type JobHandler<P = unknown> = {
  kind: string
  /** `strictObject`: campo a mais (ex.: organization_id) recusa o job. */
  payload: z.ZodType<P>
  /** `attempts`: com que tentativa o job roda (1 a `max_attempts`); o handler que não pode morrer calado usa. */
  run(job: {
    id: number
    organizationId: string
    payload: P
    attempts?: number
  }): Promise<JobResult>
}
