// O laço da fila: pega as vagas livres, roda, renova a trava (com teto) e dorme até haver trabalho.
import type { QueueDb } from '@/lib/queue/claim'
import { adiarAteORecarregar, deveEsperarSaldo } from '@/lib/queue/espera-de-saldo'
import { comLeaseVivo } from '@/lib/queue/lease-vivo'
import { proximoIntervaloOcioso } from '@/lib/queue/recuo'
import type { Job, JobHandler } from '@/lib/queue/types'
import { POLL_MS } from './wake'

const MAX_SLEEP_MS = 30_000
// Job vencido mas preso atrás de outro da mesma conversa: não girar em falso.
const MIN_SLEEP_MS = 1_000
// Teto da renovação: 3 × a trava de 10 min do Deskcomm (lease-vivo.ts).
export const LEASE_MAX_MS = 1_800_000

/** Só o código: nunca texto de erro (pode trazer dado de paciente). */
const log = (event: string, jobId?: number) => console.error(JSON.stringify({ event, jobId }))

export async function runJob(
  job: Job,
  handlers: JobHandler[],
  queue: QueueDb,
  worker: string,
): Promise<void> {
  const lease = { id: job.id, worker, claimedAt: job.claimedAt }
  const handler = handlers.find((h) => h.kind === job.kind)
  if (!handler) return queue.fail(lease, 'unknown_kind')
  const payload = handler.payload.safeParse(job.payload)
  if (!payload.success) return queue.fail(lease, 'invalid_payload')
  let result
  try {
    result = await handler.run({
      id: job.id,
      organizationId: job.organizationId,
      payload: payload.data,
      attempts: job.attempts,
      createdAt: job.createdAt,
    })
  } catch {
    log('handler_error', job.id)
    result = { ok: false as const, error: 'handler_error' }
  }
  if (result.ok) return queue.complete(lease)
  if (deveEsperarSaldo(job, result.error)) return adiarAteORecarregar(queue, job, lease)
  await queue.fail(lease, result.error, result.retryInSeconds, { terminal: result.terminal })
}

export async function runWorker({
  queue,
  handlers,
  concurrency,
  waitForWake,
  wakeGeneration = () => 0,
  onBeat,
  signal,
  workerId,
  extendEveryMs = 60_000,
  leaseMaxMs = LEASE_MAX_MS,
  idleMaxMs,
}: {
  queue: QueueDb
  handlers: JobHandler[]
  concurrency: number
  /** Resolve no aviso do banco ou depois de `ms`; `pollMs` é o ritmo sem o aviso. */
  waitForWake: (ms: number, pollMs?: number) => Promise<void>
  /** Muda a cada aviso: se mudou durante a volta, o laço não dorme. */
  wakeGeneration?: () => number
  onBeat: () => void
  signal: AbortSignal
  workerId: string
  extendEveryMs?: number
  leaseMaxMs?: number
  /** Teto do recuo da fila vazia; sem ele, o ritmo de sempre (recuo.ts). */
  idleMaxMs?: number
}): Promise<void> {
  const kinds = handlers.map((h) => h.kind)
  const running = new Set<Promise<void>>()
  const inFlight = new Set<number>()
  const start = (job: Job) => {
    // Repego o que ainda está preso aqui (passou do teto): não duplica; o banco conta a tentativa.
    if (inFlight.has(job.id)) return
    inFlight.add(job.id)
    const lease = { id: job.id, worker: workerId, claimedAt: job.claimedAt }
    // Se gravar o resultado falhar, a trava vence e o banco decide o que fazer com o job.
    const done: Promise<void> = comLeaseVivo(
      {
        intervaloMs: extendEveryMs,
        tetoMs: leaseMaxMs,
        renovar: () => queue.extend(lease),
        log: { warn: (message) => log(message, job.id) },
      },
      () => runJob(job, handlers, queue, workerId),
    )
      .catch(() => log('job_result_failed', job.id))
      .finally(() => {
        running.delete(done)
        inFlight.delete(job.id)
      })
    running.add(done)
  }

  // Passadas seguidas com a fila vazia: o expoente do recuo.
  let idleRounds = 0
  while (!signal.aborted) {
    const generation = wakeGeneration()
    let sleepMs = MAX_SLEEP_MS
    let pollMs: number | undefined
    try {
      const free = concurrency - running.size
      const claimed = free > 0 ? await queue.claim(workerId, kinds, free) : []
      claimed.forEach(start)
      onBeat()
      if (running.size < concurrency) {
        const delay = await queue.nextDelay(kinds)
        if (delay !== null) {
          sleepMs = Math.min(Math.max(delay * 1000, MIN_SLEEP_MS), MAX_SLEEP_MS)
        }
        if (delay !== null || claimed.length > 0) idleRounds = 0
        else if (idleMaxMs) {
          pollMs = proximoIntervaloOcioso({
            passadasVazias: idleRounds++,
            baseMs: POLL_MS,
            tetoMs: idleMaxMs,
          })
          sleepMs = Math.max(sleepMs, pollMs)
        }
      }
    } catch {
      log('claim_failed')
    }
    if (signal.aborted) break
    // Chegou trabalho enquanto esta volta rodava: dormir agora seria o atraso.
    if (wakeGeneration() !== generation) continue
    // Promessa nova a cada volta: uma só, sempre pendente, acumularia memória o dia todo.
    let onAbort = () => {}
    const aborted = new Promise<void>((resolve) => {
      onAbort = resolve
    })
    signal.addEventListener('abort', onAbort, { once: true })
    // Uma vaga que se abre também acorda.
    await Promise.race([waitForWake(sleepMs, pollMs), aborted, ...running])
    signal.removeEventListener('abort', onAbort)
  }
  await Promise.all(running)
}
