/**
 * Camada de banco + laço do agendador persistente (porte de lib/agent-engine/cron/scheduler.ts do
 * Deskcomm, 4e3f6b12b4). Irmão da fila: AGENDA para o futuro e, no disparo, ENFILEIRA um job em
 * app.jobs. Todo o estado mora em app.cron_jobs, então sobrevive a reinício.
 *
 * O worker não tem conexão direta ao banco: o "um por transação" do Deskcomm vira duas funções
 * SQL. `claim_due_cron` pega UM vencido com trava curta (dois laços não pegam o mesmo) e
 * `fire_cron` enfileira e reagenda no MESMO commit. Falha: `fail_cron` recua (transitória) ou
 * desliga (permanente). Clínica parada é pulada dentro do `fire_cron`.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import {
  classifyFireError,
  computeInitialRunAt,
  computeNextRunAt,
  retryBackoffMs,
  type CronSpec,
} from './schedule'

export type CronJobRow = {
  id: string
  contactId: string | null
  kind: CronSpec['kind']
  intervalMs: number | null
  cronExpr: string | null
  tz: string
  nextRunAt: Date
  attempts: number
}

export type NewCron = {
  organizationId: string
  contactId?: string
  kind: CronSpec['kind']
  intervalMs?: number
  cronExpr?: string
  tz: string
  jobKind: string
  payload?: Record<string, string | number | boolean>
  nextRunAt: Date
  maxAttempts?: number
}

export type CronDb = {
  claimDue(limit: number): Promise<CronJobRow[]>
  /** `stale`: outro laço já disparou ou alguém desligou. */
  fire(id: string, nextRunAt: Date | null): Promise<string>
  fail(id: string, code: string, permanent: boolean, retryAt: Date): Promise<string>
  schedule(cron: NewCron): Promise<string>
  /** Opt-out e passagem para pessoa: nada agendado para o contato dispara depois. */
  cancelForContact(organizationId: string, contactId: string): Promise<number>
}

// O erro leva só o SQLSTATE (é o que classifica): o texto do banco nunca sai daqui.
function check<T>(res: { data: T; error: { code?: string } | null }): NonNullable<T> {
  if (res.error) throw Object.assign(new Error('cron_db_error'), { code: res.error.code })
  return res.data as NonNullable<T>
}

export function createCronDb(client: AppSupabaseClient): CronDb {
  return {
    async claimDue(limit) {
      const rows = check(await client.rpc('claim_due_cron', { p_limit: limit }))
      return (rows ?? []).map((r) => ({
        id: r.id,
        contactId: r.contact_id,
        kind: r.kind as CronSpec['kind'],
        intervalMs: r.interval_ms,
        cronExpr: r.cron_expr,
        tz: r.tz,
        nextRunAt: new Date(r.next_run_at),
        attempts: r.attempts,
      }))
    },
    async fire(id, nextRunAt) {
      return check(
        await client.rpc('fire_cron', {
          p_id: id,
          p_next_run_at: nextRunAt?.toISOString() ?? null,
        }),
      )
    },
    async fail(id, code, permanent, retryAt) {
      return check(
        await client.rpc('fail_cron', {
          p_id: id,
          p_error: code,
          p_permanent: permanent,
          p_retry_at: retryAt.toISOString(),
        }),
      )
    },
    async schedule(cron) {
      return check(
        await client.rpc('schedule_cron', {
          p_org: cron.organizationId,
          p_kind: cron.kind,
          p_job_kind: cron.jobKind,
          p_next_run_at: cron.nextRunAt.toISOString(),
          p_contact_id: cron.contactId ?? null,
          p_interval_ms: cron.intervalMs ?? null,
          p_cron_expr: cron.cronExpr ?? null,
          p_tz: cron.tz,
          p_payload: cron.payload ?? {},
          p_max_attempts: cron.maxAttempts,
        }),
      )
    },
    async cancelForContact(organizationId, contactId) {
      return check(
        await client.rpc('cancel_contact_crons', {
          p_org: organizationId,
          p_contact_id: contactId,
        }),
      )
    },
  }
}

export type ScheduleCronInput = {
  spec: CronSpec
  jobKind: string
  contactId?: string
  payload?: NewCron['payload']
  maxAttempts?: number
  /** Janela do espalhamento determinístico. */
  staggerWindowMs: number
  /** Relógio injetável (testes). */
  now?: () => number
}

/**
 * Cria um agendamento. O 1.º disparo já sai com o espalhamento (hash do contato) e expressão ou
 * fuso impossível estoura aqui, antes de gravar.
 */
export async function scheduleCronJob(
  db: CronDb,
  organizationId: string,
  input: ScheduleCronInput,
): Promise<string> {
  const { spec } = input
  const nowMs = (input.now ?? Date.now)()
  const seed = input.contactId ?? organizationId
  return db.schedule({
    organizationId,
    contactId: input.contactId,
    kind: spec.kind,
    intervalMs: spec.kind === 'every' ? spec.intervalMs : undefined,
    cronExpr: spec.kind === 'cron' ? spec.expr : undefined,
    tz: spec.kind === 'cron' ? spec.tz : 'UTC',
    jobKind: input.jobKind,
    payload: input.payload,
    maxAttempts: input.maxAttempts,
    nextRunAt: computeInitialRunAt(spec, nowMs, input.staggerWindowMs, seed),
  })
}

export type CronTickConfig = {
  /** Máximo de disparos por volta. */
  batchSize: number
  /** Janela do espalhamento no reagendamento. */
  staggerWindowMs: number
  /** Base do recuo da falha transitória. */
  retryBaseMs: number
  /** Relógio injetável (testes). */
  now?: () => number
}

export type CronTickResult = { fired: number; retried: number; disabled: number; skipped: number }

type Log = (event: string, detail?: Record<string, unknown>) => void

function specFromRow(row: CronJobRow): CronSpec {
  switch (row.kind) {
    case 'at':
      return { kind: 'at', at: row.nextRunAt }
    case 'every':
      return { kind: 'every', intervalMs: Number(row.intervalMs) }
    case 'cron':
      return { kind: 'cron', expr: row.cronExpr ?? '', tz: row.tz }
  }
}

async function fireOne(db: CronDb, cron: CronJobRow, cfg: CronTickConfig, log: Log) {
  const nowMs = (cfg.now ?? Date.now)()
  try {
    const next = computeNextRunAt(
      specFromRow(cron),
      cron.nextRunAt.getTime(),
      nowMs,
      cfg.staggerWindowMs,
      cron.contactId ?? cron.id,
    )
    return await db.fire(cron.id, next)
  } catch (error) {
    const permanent = classifyFireError(error) === 'permanent'
    const code = (error as { code?: unknown }).code
    const safe = typeof code === 'string' && code ? code : 'fire_failed'
    const retryAt = new Date(nowMs + retryBackoffMs(cron.attempts + 1, cfg.retryBaseMs))
    const outcome = await db.fail(cron.id, safe, permanent, retryAt)
    log('cron_fire_failed', { cronId: cron.id, code: safe, outcome })
    return outcome
  }
}

/** Uma volta: dispara até `batchSize` vencidos, um de cada vez (um podre não derruba os outros). */
export async function tickCron(db: CronDb, cfg: CronTickConfig, log: Log): Promise<CronTickResult> {
  const result: CronTickResult = { fired: 0, retried: 0, disabled: 0, skipped: 0 }
  for (let i = 0; i < cfg.batchSize; i += 1) {
    const [cron] = await db.claimDue(1)
    if (!cron) break
    const outcome = await fireOne(db, cron, cfg, log)
    if (outcome !== 'stale') result[outcome as keyof CronTickResult] += 1
  }
  return result
}

/**
 * O laço do worker. Volta falhada loga e espera o intervalo (o próprio laço é a recuperação) e
 * NÃO bate no /healthz. Encerra quando `signal` aborta.
 */
export async function runCronLoop(
  db: CronDb,
  cfg: CronTickConfig & { intervalMs: number },
  log: Log,
  signal: AbortSignal,
  onBeat: () => void,
): Promise<void> {
  while (!signal.aborted) {
    try {
      const tick = await tickCron(db, cfg, log)
      onBeat()
      if (tick.fired + tick.retried + tick.disabled + tick.skipped > 0) log('cron_tick', tick)
    } catch {
      log('cron_tick_failed')
    }
    try {
      await sleep(cfg.intervalMs, undefined, { signal })
    } catch {
      break // abortado durante a espera: desligamento
    }
  }
}
