// Acesso à fila: cada método chama a sua função do banco e o erro nunca leva o texto do banco.
import { describe, expect, it, vi } from 'vitest'
import { createQueueDb, type QueueDb } from '@/lib/queue/claim'
import type { AppSupabaseClient } from '@/lib/supabase/types'

function setup(data: unknown = null, error: unknown = null) {
  const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<unknown>>(
    async () => ({ data, error }),
  )
  return { rpc, queue: createQueueDb({ rpc } as unknown as AppSupabaseClient) }
}

const LEASE = { id: 7, worker: 'w1', claimedAt: '2026-12-15 10:00:00.123456+00' }

describe('createQueueDb', () => {
  it('claim: claim_jobs e a clínica vem da linha', async () => {
    const t = setup([
      {
        id: 7,
        organization_id: 'org-a',
        kind: 'send_message',
        payload: { x: 1 },
        attempts: 2,
        claimed_at: '2026-12-15 10:00:00.123456+00',
        created_at: '2026-12-15T09:00:00+00:00',
      },
    ])
    await expect(t.queue.claim('w1', ['send_message'], 3)).resolves.toEqual([
      {
        id: 7,
        organizationId: 'org-a',
        kind: 'send_message',
        payload: { x: 1 },
        attempts: 2,
        claimedAt: '2026-12-15 10:00:00.123456+00',
        createdAt: '2026-12-15T09:00:00+00:00',
      },
    ])
    expect(t.rpc).toHaveBeenCalledWith('claim_jobs', {
      p_worker: 'w1',
      p_kinds: ['send_message'],
      p_limit: 3,
    })
  })

  const mark = { p_id: 7, p_worker: 'w1', p_claimed_at: LEASE.claimedAt }

  it.each<[string, (q: QueueDb) => Promise<unknown>, Record<string, unknown>]>([
    ['complete_job', (q) => q.complete(LEASE), mark],
    ['extend_job_lock', (q) => q.extend(LEASE), mark],
    ['begin_job_effect', (q) => q.beginEffect(7), { p_id: 7 }],
  ])('%s', async (name, call, args) => {
    const t = setup()
    await call(t.queue)
    expect(t.rpc).toHaveBeenCalledWith(name, args)
  })

  it('extend: falso quando o job já não é desta aquisição', async () => {
    await expect(setup(false).queue.extend(LEASE)).resolves.toBe(false)
    await expect(setup(true).queue.extend(LEASE)).resolves.toBe(true)
  })

  it('fail: terminal e motivo da espera vão ao banco', async () => {
    const t = setup()
    await t.queue.fail(LEASE, 'boom', undefined, { terminal: true })
    expect(t.rpc).toHaveBeenLastCalledWith('fail_job', {
      ...mark,
      p_error: 'boom',
      p_retry_in: null,
      p_terminal: true,
    })
    await t.queue.fail(LEASE, null, 120, { waitReason: 'waiting_credit' })
    expect(t.rpc).toHaveBeenLastCalledWith('fail_job', {
      ...mark,
      p_error: null,
      p_retry_in: 120,
      p_wait_reason: 'waiting_credit',
    })
  })

  it('fail: erro com prazo, e adiamento com erro nulo', async () => {
    const t = setup()
    await t.queue.fail(LEASE, 'boom', 90)
    expect(t.rpc).toHaveBeenLastCalledWith('fail_job', {
      ...mark,
      p_error: 'boom',
      p_retry_in: 90,
    })
    await t.queue.fail(LEASE, null)
    const args = t.rpc.mock.lastCall![1]
    expect(args).toMatchObject({ p_id: 7, p_error: null })
    expect(args.p_retry_in ?? null).toBeNull()
  })

  it('beginEffect: falso quando outra execução já marcou', async () => {
    await expect(setup(false).queue.beginEffect(7)).resolves.toBe(false)
    await expect(setup(true).queue.beginEffect(7)).resolves.toBe(true)
  })

  it('nextDelay: segundos, 0 ou nulo', async () => {
    const t = setup(12)
    await expect(t.queue.nextDelay(['a'])).resolves.toBe(12)
    expect(t.rpc).toHaveBeenCalledWith('next_job_delay', { p_kinds: ['a'] })
    await expect(setup(0).queue.nextDelay(['a'])).resolves.toBe(0)
    await expect(setup(null).queue.nextDelay(['a'])).resolves.toBeNull()
  })

  it.each<[string, (q: QueueDb) => Promise<unknown>]>([
    ['claim', (q) => q.claim('w', ['a'], 1)],
    ['complete', (q) => q.complete(LEASE)],
    ['fail', (q) => q.fail(LEASE, 'x')],
    ['extend', (q) => q.extend(LEASE)],
    ['beginEffect', (q) => q.beginEffect(1)],
    ['nextDelay', (q) => q.nextDelay(['a'])],
  ])('%s: erro do banco vira Error sem o texto dele', async (_name, call) => {
    const t = setup(null, { code: '23505', message: 'segredo do banco', details: 'linha x' })
    const error = await call(t.queue).then(
      () => null,
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(Error)
    expect(`${(error as Error).message} ${JSON.stringify(error)}`).not.toMatch(/segredo|linha x/)
  })
})
