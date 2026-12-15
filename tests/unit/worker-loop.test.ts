// Worker: um job, o laço (vagas, batida, sono, trava, desligar) e a saúde.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { QueueDb } from '@/lib/queue/claim'
import type { JobHandler, JobResult } from '@/lib/queue/types'
import { createHealth } from '@/workers/agent/health'
import { runJob, runWorker } from '@/workers/agent/loop'

const job = (id: number, over: { kind?: string; payload?: unknown; createdAt?: string } = {}) => ({
  id,
  organizationId: 'org-a',
  kind: 'k',
  payload: { n: id } as unknown,
  attempts: 1,
  claimedAt: 'marca-' + id,
  createdAt: new Date().toISOString(),
  ...over,
})
const lease = (id: number) => ({ id, worker: 'w-teste', claimedAt: 'marca-' + id })

const schema = z.strictObject({ n: z.number() })
type Payload = z.infer<typeof schema>

function handlerOf(run: JobHandler<Payload>['run'] = async () => ({ ok: true })) {
  return { kind: 'k', payload: schema, run: vi.fn(run) }
}

function queueOf(pending: ReturnType<typeof job>[] = [], delay: number | null = null) {
  return {
    claim: vi.fn<QueueDb['claim']>(async (_worker, _kinds, limit) => pending.splice(0, limit)),
    complete: vi.fn<QueueDb['complete']>(async () => {}),
    fail: vi.fn<QueueDb['fail']>(async () => {}),
    extend: vi.fn<QueueDb['extend']>(async () => true),
    beginEffect: vi.fn<QueueDb['beginEffect']>(async () => true),
    nextDelay: vi.fn<QueueDb['nextDelay']>(async () => delay),
  }
}

describe('runJob', () => {
  it('ok: roda com a clínica do job e completa', async () => {
    const queue = queueOf()
    const handler = handlerOf()
    await runJob(job(1), [handler], queue, 'w-teste')
    expect(handler.run).toHaveBeenCalledWith({
      id: 1,
      organizationId: 'org-a',
      payload: { n: 1 },
      attempts: 1,
      createdAt: expect.any(String),
    })
    expect(queue.complete).toHaveBeenCalledWith(lease(1))
    expect(queue.fail).not.toHaveBeenCalled()
  })

  it.each<[JobResult, unknown[]]>([
    [{ ok: false, error: 'x', retryInSeconds: 9 }, [lease(1), 'x', 9, { terminal: undefined }]],
    [{ ok: false, error: null, retryInSeconds: 60 }, [lease(1), null, 60, { terminal: undefined }]],
    [{ ok: false, error: 'x', terminal: true }, [lease(1), 'x', undefined, { terminal: true }]],
  ])('%j vira fail', async (result, args) => {
    const queue = queueOf()
    await runJob(job(1), [handlerOf(async () => result)], queue, 'w-teste')
    expect(queue.fail).toHaveBeenCalledWith(...args)
    expect(queue.complete).not.toHaveBeenCalled()
  })

  it('organization_id no payload: invalid_payload e o handler não roda', async () => {
    const queue = queueOf()
    const handler = handlerOf()
    await runJob(
      job(1, { payload: { n: 1, organization_id: 'org-b' } }),
      [handler],
      queue,
      'w-teste',
    )
    expect(handler.run).not.toHaveBeenCalled()
    expect(queue.fail.mock.calls[0]!.slice(0, 2)).toEqual([lease(1), 'invalid_payload'])
    expect(queue.complete).not.toHaveBeenCalled()
  })

  it('exceção: handler_error, sem o texto dela', async () => {
    const queue = queueOf()
    const handler = handlerOf(async () => {
      throw new Error('texto do paciente')
    })
    await runJob(job(1), [handler], queue, 'w-teste')
    expect(queue.fail.mock.calls[0]!.slice(0, 2)).toEqual([lease(1), 'handler_error'])
    expect(JSON.stringify(queue.fail.mock.calls)).not.toContain('paciente')
  })

  it('tipo sem handler: unknown_kind', async () => {
    const queue = queueOf()
    await runJob(job(1, { kind: 'outro' }), [handlerOf()], queue, 'w-teste')
    expect(queue.fail.mock.calls[0]!.slice(0, 2)).toEqual([lease(1), 'unknown_kind'])
  })

  const noCredit = () => handlerOf(async () => ({ ok: false, error: 'no_credit' }))
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

  it.each([
    [0, 120],
    [31 * 60_000, 600],
  ])('sem saldo há %i ms: volta em %i s sem gastar tentativa', async (age, seconds) => {
    const queue = queueOf()
    await runJob(job(1, { createdAt: ago(age) }), [noCredit()], queue, 'w-teste')
    expect(queue.fail).toHaveBeenCalledWith(lease(1), null, seconds, {
      waitReason: 'waiting_credit',
    })
  })

  it('sem saldo há 6 h: falha normal, gasta a tentativa', async () => {
    const queue = queueOf()
    await runJob(job(1, { createdAt: ago(6 * 3_600_000) }), [noCredit()], queue, 'w-teste')
    expect(queue.fail).toHaveBeenCalledWith(lease(1), 'no_credit', undefined, {
      terminal: undefined,
    })
  })
})

describe('runWorker', () => {
  const stop: (() => Promise<void>)[] = []
  afterEach(async () => {
    while (stop.length) await stop.pop()!()
  })

  function start(
    queue: ReturnType<typeof queueOf>,
    handler: ReturnType<typeof handlerOf>,
    over: {
      concurrency?: number
      extendEveryMs?: number
      leaseMaxMs?: number
      wakeGeneration?: () => number
    } = {},
  ) {
    const controller = new AbortController()
    const onBeat = vi.fn()
    const waits: number[] = []
    const polls: (number | undefined)[] = []
    let done = false
    const running = runWorker({
      queue,
      handlers: [handler],
      concurrency: 2,
      // acorda logo: o tempo pedido é só anotado
      waitForWake: (ms: number, pollMs?: number) => {
        waits.push(ms)
        polls.push(pollMs)
        return new Promise<void>((resolve) => setTimeout(resolve, 2))
      },
      onBeat,
      signal: controller.signal,
      workerId: 'w-teste',
      ...over,
    }).then(() => {
      done = true
    })
    const abort = () => controller.abort()
    stop.push(async () => {
      abort()
      await running
    })
    return { abort, running, onBeat, waits, polls, isDone: () => done }
  }

  /** Handler que só termina quando o teste manda. */
  function held() {
    const open: (() => void)[] = []
    let max = 0
    let now = 0
    const handler = handlerOf(async () => {
      now += 1
      max = Math.max(max, now)
      await new Promise<void>((resolve) => open.push(resolve))
      now -= 1
      return { ok: true }
    })
    return {
      handler,
      max: () => max,
      releaseAll: () => open.splice(0).forEach((resolve) => resolve()),
    }
  }

  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  it('roda até `concurrency` em paralelo e só pede as vagas livres', async () => {
    const queue = queueOf([1, 2, 3, 4, 5].map((id) => job(id)))
    const h = held()
    start(queue, h.handler)
    await vi.waitFor(() => expect(h.handler.run).toHaveBeenCalledTimes(2))
    expect(queue.claim).toHaveBeenCalledWith('w-teste', ['k'], 2)
    await pause(20)
    expect(h.handler.run).toHaveBeenCalledTimes(2)
    await vi.waitFor(() => {
      h.releaseAll()
      expect(queue.complete).toHaveBeenCalledTimes(5)
    })
    expect(h.max()).toBe(2)
    for (const [, , limit] of queue.claim.mock.calls) {
      expect(limit).toBeGreaterThan(0)
      expect(limit).toBeLessThanOrEqual(2)
    }
  })

  it('claim falhando: não bate e não cai', async () => {
    const queue = queueOf()
    queue.claim.mockRejectedValue(new Error('banco fora'))
    const w = start(queue, handlerOf())
    await vi.waitFor(() => expect(queue.claim.mock.calls.length).toBeGreaterThan(2))
    expect(w.onBeat).not.toHaveBeenCalled()
    expect(w.isDone()).toBe(false)
  })

  it('claim que deu certo bate', async () => {
    const w = start(queueOf(), handlerOf())
    await vi.waitFor(() => expect(w.onBeat).toHaveBeenCalled())
  })

  it('com todas as vagas ocupadas continua batendo', async () => {
    const h = held()
    const w = start(queueOf([job(1)]), h.handler, { concurrency: 1 })
    await vi.waitFor(() => expect(h.handler.run).toHaveBeenCalled())
    const before = w.onBeat.mock.calls.length
    await vi.waitFor(() => expect(w.onBeat.mock.calls.length).toBeGreaterThan(before + 1))
    h.releaseAll()
  })

  it.each<[number | null, number]>([
    [null, 30_000],
    [300, 30_000],
    [5, 5_000],
  ])('próximo job em %s s: dorme %i ms', async (delay, expected) => {
    const w = start(queueOf([], delay), handlerOf())
    await vi.waitFor(() => expect(w.waits.length).toBeGreaterThan(0))
    expect(w.waits[0]).toBe(expected)
    expect(Math.max(...w.waits)).toBeLessThanOrEqual(30_000)
  })

  it('renova a trava de job longo e para quando ele acaba', async () => {
    const queue = queueOf([job(1)])
    const h = held()
    start(queue, h.handler, { extendEveryMs: 10 })
    await vi.waitFor(() => expect(queue.extend.mock.calls.length).toBeGreaterThanOrEqual(2))
    expect(queue.extend).toHaveBeenCalledWith(lease(1))
    h.releaseAll()
    await vi.waitFor(() => expect(queue.complete).toHaveBeenCalledWith(lease(1)))
    const after = queue.extend.mock.calls.length
    await pause(50)
    expect(queue.extend.mock.calls.length).toBe(after)
  })

  it('passado o teto, para de renovar a trava do handler preso', async () => {
    const queue = queueOf([job(1)])
    const h = held()
    start(queue, h.handler, { extendEveryMs: 10, leaseMaxMs: 35 })
    await pause(120)
    const calls = queue.extend.mock.calls.length
    expect(calls).toBeGreaterThanOrEqual(1)
    await pause(60)
    expect(queue.extend.mock.calls.length).toBe(calls)
    h.releaseAll()
  })

  it('sem o teto do recuo, a fila vazia não pede ritmo próprio', async () => {
    const w = start(queueOf(), handlerOf())
    await vi.waitFor(() => expect(w.polls.length).toBeGreaterThan(3))
    expect(new Set(w.polls)).toEqual(new Set([undefined]))
    expect(new Set(w.waits)).toEqual(new Set([30_000]))
  })

  it('aviso que chegou durante a volta: não dorme, pergunta de novo', async () => {
    let generation = 0
    const queue = queueOf()
    queue.nextDelay.mockImplementationOnce(async () => {
      generation += 1
      return null
    })
    let claimsAtFirstSleep = 0
    let sleeps = () => 0
    const w = start(queue, handlerOf(), {
      wakeGeneration: () => {
        if (sleeps() === 0) claimsAtFirstSleep = queue.claim.mock.calls.length
        return generation
      },
    })
    sleeps = () => w.waits.length
    await vi.waitFor(() => expect(w.waits.length).toBeGreaterThan(0))
    expect(claimsAtFirstSleep).toBe(2)
  })

  it('ao desligar: não pega job novo, espera o que está rodando e resolve', async () => {
    const pending = [job(1)]
    const queue = queueOf(pending)
    const h = held()
    const w = start(queue, h.handler)
    await vi.waitFor(() => expect(h.handler.run).toHaveBeenCalled())
    w.abort()
    pending.push(job(2))
    await pause(30)
    expect(w.isDone()).toBe(false)
    h.releaseAll()
    await w.running
    expect(queue.complete).toHaveBeenCalledWith(lease(1))
    expect(h.handler.run).toHaveBeenCalledTimes(1)
  })
})

describe('createHealth', () => {
  it('503 sem batida recente, 200 com', () => {
    let now = 1_000_000
    const health = createHealth({ now: () => now, version: 'v-teste' })
    expect(health.check()).toMatchObject({ status: 503, body: { ok: false, version: 'v-teste' } })
    health.beat()
    expect(health.check()).toEqual({
      status: 200,
      body: { ok: true, version: 'v-teste', lastLoopAgeMs: 0 },
    })
    now += 59_999
    expect(health.check()).toMatchObject({ status: 200, body: { lastLoopAgeMs: 59_999 } })
    now += 2
    expect(health.check()).toMatchObject({ status: 503, body: { ok: false } })
    health.beat()
    expect(health.check().status).toBe(200)
  })
})

describe('createHealth por laço', () => {
  it('um laço parado além do limite dele dá 503, mesmo com os outros vivos', () => {
    let now = 0
    const health = createHealth({
      now: () => now,
      version: 'v',
      loops: { queue: 60_000, cron: 300_000 },
    })
    health.beat()
    expect(health.check().status).toBe(503)
    health.beat('cron')
    expect(health.check()).toMatchObject({ status: 200, body: { loops: { queue: 0, cron: 0 } } })
    now = 299_999
    health.beat()
    expect(health.check().status).toBe(200)
    now = 300_000
    expect(health.check()).toMatchObject({ status: 503, body: { ok: false } })
  })
})

describe('job repego pelo mesmo processo (2.8r)', () => {
  it('handler preso além do teto não ganha uma segunda cópia ocupando outra vaga', async () => {
    const controller = new AbortController()
    let release = () => {}
    const run = vi.fn(
      () =>
        new Promise<{ ok: true }>((resolve) => {
          release = () => resolve({ ok: true })
        }),
    )
    const job = {
      id: 7,
      organizationId: 'org',
      kind: 'kb_index',
      payload: {},
      attempts: 1,
      claimedAt: 'a',
      createdAt: new Date().toISOString(),
    }
    let rounds = 0
    const queue = {
      claim: vi.fn(async () => (rounds++ < 3 ? [{ ...job, claimedAt: `a${rounds}` }] : [])),
      complete: vi.fn(async () => {}),
      fail: vi.fn(async () => {}),
      extend: vi.fn(async () => false),
      beginEffect: vi.fn(async () => true),
      nextDelay: vi.fn(async () => 0),
    }
    const done = runWorker({
      queue,
      handlers: [{ kind: 'kb_index', payload: z.object({}), run }],
      concurrency: 4,
      waitForWake: async () => {
        if (rounds >= 3) controller.abort()
      },
      onBeat: () => {},
      signal: controller.signal,
      workerId: 'w',
    })
    await vi.waitFor(() => expect(rounds).toBeGreaterThanOrEqual(3))
    expect(run).toHaveBeenCalledTimes(1)
    release()
    await done
  })
})
