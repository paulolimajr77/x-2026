// O laço do worker: pega as vagas livres, roda, renova a trava e dorme até haver trabalho.
import type { QueueDb } from '@/lib/queue/claim'
import type { Job, JobHandler } from '@/lib/queue/types'

const MAX_SLEEP_MS = 30_000
// Job vencido mas preso atrás de outro da mesma conversa: não girar em falso.
const MIN_SLEEP_MS = 1_000

/** Só o código: nunca texto de erro (pode trazer dado de paciente). */
const log = (event: string, jobId?: number) => console.error(JSON.stringify({ event, jobId }))

export async function runJob(job: Job, handlers: JobHandler[], queue: QueueDb): Promise<void> {
  const handler = handlers.find((h) => h.kind === job.kind)
  if (!handler) return queue.fail(job.id, 'unknown_kind')
  const payload = handler.payload.safeParse(job.payload)
  if (!payload.success) return queue.fail(job.id, 'invalid_payload')
  let result
  try {
    result = await handler.run({
      id: job.id,
      organizationId: job.organizationId,
      payload: payload.data,
      attempts: job.attempts,
    })
  } catch {
    log('handler_error', job.id)
    result = { ok: false as const, error: 'handler_error', retryInSeconds: undefined }
  }
  if (result.ok) await queue.complete(job.id)
  else await queue.fail(job.id, result.error, result.retryInSeconds)
}

export async function runWorker({
  queue,
  handlers,
  concurrency,
  waitForWake,
  onBeat,
  signal,
  workerId,
  extendEveryMs = 60_000,
}: {
  queue: QueueDb
  handlers: JobHandler[]
  concurrency: number
  /** Resolve no aviso do banco ou depois de `ms`. */
  waitForWake: (ms: number) => Promise<void>
  onBeat: () => void
  signal: AbortSignal
  workerId: string
  extendEveryMs?: number
}): Promise<void> {
  const kinds = handlers.map((h) => h.kind)
  const running = new Set<Promise<void>>()
  const start = (job: Job) => {
    const extend = setInterval(
      () => void queue.extend(job.id).catch(() => log('extend_failed', job.id)),
      extendEveryMs,
    )
    // Se gravar o resultado falhar, a trava vence e o banco decide o que fazer com o job.
    const done: Promise<void> = runJob(job, handlers, queue)
      .catch(() => log('job_result_failed', job.id))
      .finally(() => {
        clearInterval(extend)
        running.delete(done)
      })
    running.add(done)
  }

  while (!signal.aborted) {
    let sleepMs = MAX_SLEEP_MS
    try {
      const free = concurrency - running.size
      if (free > 0) (await queue.claim(workerId, kinds, free)).forEach(start)
      onBeat()
      if (running.size < concurrency) {
        const delay = await queue.nextDelay(kinds)
        if (delay !== null) {
          sleepMs = Math.min(Math.max(delay * 1000, MIN_SLEEP_MS), MAX_SLEEP_MS)
        }
      }
    } catch {
      log('claim_failed')
    }
    if (signal.aborted) break
    // Promessa nova a cada volta: uma só, sempre pendente, acumularia memória o dia todo.
    let onAbort = () => {}
    const aborted = new Promise<void>((resolve) => {
      onAbort = resolve
    })
    signal.addEventListener('abort', onAbort, { once: true })
    // Uma vaga que se abre também acorda.
    await Promise.race([waitForWake(sleepMs), aborted, ...running])
    signal.removeEventListener('abort', onAbort)
  }
  await Promise.all(running)
}
