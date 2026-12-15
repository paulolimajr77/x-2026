// O laço do agendador (porte de lib/agent-engine/cron/scheduler.ts do Deskcomm, 4e3f6b12b4). Um
// disparo por vez; "um job só", a clínica parada e o rollback são do banco (626_queue_repair).
import { describe, expect, it, vi } from 'vitest'
import {
  createCronDb,
  runCronLoop,
  scheduleCronJob,
  tickCron,
  type CronDb,
  type CronJobRow,
} from '@/lib/cron/scheduler'
import type { AppSupabaseClient } from '@/lib/supabase/types'

const NOW = Date.parse('2026-12-15T12:00:00Z')
const HOUR = 3_600_000
const cfg = { batchSize: 10, staggerWindowMs: 0, retryBaseMs: 30_000, now: () => NOW }
const log = vi.fn()

const row = (over: Partial<CronJobRow> = {}): CronJobRow => ({
  id: 'cron-1',
  contactId: 'contato-1',
  kind: 'every',
  intervalMs: HOUR,
  cronExpr: null,
  tz: 'UTC',
  nextRunAt: new Date(NOW - 1000),
  attempts: 0,
  ...over,
})

function dbOf(due: CronJobRow[] = []) {
  return {
    claimDue: vi.fn<CronDb['claimDue']>(async (limit) => due.splice(0, limit)),
    fire: vi.fn<CronDb['fire']>(async () => 'fired'),
    fail: vi.fn<CronDb['fail']>(async () => 'retried'),
    schedule: vi.fn<CronDb['schedule']>(async () => 'novo'),
    cancelForContact: vi.fn<CronDb['cancelForContact']>(async () => 0),
  }
}

describe('tickCron', () => {
  it('dispara um por vez, com o próximo instante calculado', async () => {
    const db = dbOf([row(), row({ id: 'cron-2', kind: 'at', intervalMs: null })])
    await expect(tickCron(db, cfg, log)).resolves.toEqual({
      fired: 2,
      retried: 0,
      disabled: 0,
      skipped: 0,
    })
    expect(db.claimDue).toHaveBeenCalledWith(1)
    expect(db.fire.mock.calls).toEqual([
      ['cron-1', new Date(NOW - 1000 + HOUR)],
      ['cron-2', null],
    ])
  })

  it('para no limite por volta', async () => {
    const db = dbOf(Array.from({ length: 50 }, (_, i) => row({ id: `c${i}` })))
    await tickCron(db, { ...cfg, batchSize: 20 }, log)
    expect(db.fire).toHaveBeenCalledTimes(20)
  })

  it('clínica parada conta como pulado; disparo perdido para outro laço não conta', async () => {
    const db = dbOf([row(), row({ id: 'c2' })])
    db.fire.mockResolvedValueOnce('skipped').mockResolvedValueOnce('stale')
    await expect(tickCron(db, cfg, log)).resolves.toMatchObject({ fired: 0, skipped: 1 })
  })

  it.each([
    ['23514', true],
    ['08006', false],
  ])('falha %s: permanente=%s', async (code, permanent) => {
    const db = dbOf([row()])
    db.fire.mockRejectedValue(Object.assign(new Error('texto do banco'), { code }))
    await tickCron(db, cfg, log)
    expect(db.fail).toHaveBeenCalledWith('cron-1', code, permanent, new Date(NOW + 30_000))
    expect(JSON.stringify(log.mock.calls)).not.toContain('texto do banco')
  })

  it('o recuo da falha cresce com as tentativas já gastas', async () => {
    const db = dbOf([row({ attempts: 2 })])
    db.fire.mockRejectedValue(new Error('x'))
    await tickCron(db, cfg, log)
    expect(db.fail).toHaveBeenCalledWith('cron-1', 'fire_failed', false, new Date(NOW + 120_000))
  })

  it('expressão que ficou impossível: falha registrada, sem disparar', async () => {
    const db = dbOf([row({ kind: 'cron', intervalMs: null, cronExpr: '0 0 31 2 *' })])
    await tickCron(db, cfg, log)
    expect(db.fire).not.toHaveBeenCalled()
    expect(db.fail).toHaveBeenCalledTimes(1)
  }, 60_000) // o nextRunAt do Deskcomm varre anos antes de desistir
})

describe('runCronLoop', () => {
  it('bate só quando a volta dá certo, segue depois da falha e encerra no aborto', async () => {
    const db = dbOf()
    db.claimDue.mockRejectedValueOnce(new Error('banco fora')).mockResolvedValue([])
    const onBeat = vi.fn()
    const controller = new AbortController()
    const running = runCronLoop(db, { ...cfg, intervalMs: 5 }, log, controller.signal, onBeat)
    await vi.waitFor(() => expect(onBeat.mock.calls.length).toBeGreaterThan(1))
    expect(db.claimDue.mock.calls.length).toBeGreaterThan(onBeat.mock.calls.length)
    controller.abort()
    await running
  })
})

describe('scheduleCronJob', () => {
  const input = { jobKind: 'followup_step', staggerWindowMs: 0, now: () => NOW }

  it('grava o 1.º disparo já calculado, no fuso da linha', async () => {
    const db = dbOf()
    await scheduleCronJob(db, 'org-a', {
      ...input,
      spec: { kind: 'cron', expr: '0 9 * * *', tz: 'America/Sao_Paulo' },
    })
    expect(db.schedule).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-a',
        kind: 'cron',
        cronExpr: '0 9 * * *',
        tz: 'America/Sao_Paulo',
        nextRunAt: new Date('2026-12-16T12:00:00Z'),
      }),
    )
  })

  it('expressão impossível é recusada antes de chegar ao banco', async () => {
    const db = dbOf()
    await expect(
      scheduleCronJob(db, 'org-a', {
        ...input,
        spec: { kind: 'cron', expr: '0 0 31 2 *', tz: 'UTC' },
      }),
    ).rejects.toThrow()
    expect(db.schedule).not.toHaveBeenCalled()
  }, 60_000) // o nextRunAt do Deskcomm varre anos antes de desistir
})

describe('createCronDb', () => {
  const setup = (data: unknown, error: unknown = null) => {
    const rpc = vi.fn(async () => ({ data, error }))
    return { rpc, db: createCronDb({ rpc } as unknown as AppSupabaseClient) }
  }

  it('claim_due_cron vira a linha do laço', async () => {
    const t = setup([
      {
        id: 'c',
        contact_id: null,
        kind: 'every',
        interval_ms: HOUR,
        cron_expr: null,
        tz: 'UTC',
        next_run_at: '2026-12-15T12:00:00+00:00',
        attempts: 0,
      },
    ])
    await expect(t.db.claimDue(1)).resolves.toEqual([
      row({ id: 'c', contactId: null, nextRunAt: new Date(NOW) }),
    ])
    expect(t.rpc).toHaveBeenCalledWith('claim_due_cron', { p_limit: 1 })
  })

  it('o erro leva só o SQLSTATE', async () => {
    const t = setup(null, { code: '23514', message: 'segredo' })
    const error = await t.db.fire('c', null).catch((e: unknown) => e as Error & { code: string })
    expect(error).toMatchObject({ code: '23514', message: 'cron_db_error' })
  })
})
