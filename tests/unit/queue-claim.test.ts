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

describe('createQueueDb', () => {
  it('claim: claim_jobs e a clínica vem da linha', async () => {
    const t = setup([
      { id: 7, organization_id: 'org-a', kind: 'send_message', payload: { x: 1 }, attempts: 2 },
    ])
    await expect(t.queue.claim('w1', ['send_message'], 3)).resolves.toEqual([
      { id: 7, organizationId: 'org-a', kind: 'send_message', payload: { x: 1 }, attempts: 2 },
    ])
    expect(t.rpc).toHaveBeenCalledWith('claim_jobs', {
      p_worker: 'w1',
      p_kinds: ['send_message'],
      p_limit: 3,
    })
  })

  it.each<[string, (q: QueueDb) => Promise<unknown>]>([
    ['complete_job', (q) => q.complete(7)],
    ['extend_job_lock', (q) => q.extend(7)],
    ['begin_job_effect', (q) => q.beginEffect(7)],
  ])('%s', async (name, call) => {
    const t = setup()
    await call(t.queue)
    expect(t.rpc).toHaveBeenCalledWith(name, { p_id: 7 })
  })

  it('fail: erro com prazo, e adiamento com erro nulo', async () => {
    const t = setup()
    await t.queue.fail(7, 'boom', 90)
    expect(t.rpc).toHaveBeenLastCalledWith('fail_job', {
      p_id: 7,
      p_error: 'boom',
      p_retry_in: 90,
    })
    await t.queue.fail(7, null)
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
    ['complete', (q) => q.complete(1)],
    ['fail', (q) => q.fail(1, 'x')],
    ['extend', (q) => q.extend(1)],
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
