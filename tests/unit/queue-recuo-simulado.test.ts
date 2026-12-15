// O recuo da fila vazia no FIO do laço, com relógio dublado. Porte de
// tests/unit/fila-recuo-simulado.test.ts do Deskcomm (4e3f6b12b4) sobre o laço daqui: a conta pura
// está em queue-recuo.test.ts; aqui o que se prova é o call site.
import { describe, expect, it } from 'vitest'
import type { QueueDb } from '@/lib/queue/claim'
import { runWorker } from '@/workers/agent/loop'

const HORIZON_MS = 600_000
const BASE_MS = 2_000
const MAX_MS = 60_000

async function bench(opts: {
  answer: (query: number) => number | null
  idleMaxMs?: number
  horizonMs?: number
}) {
  const horizon = opts.horizonMs ?? HORIZON_MS
  let now = 0
  let queries = 0
  const sleeps: number[] = []
  const controller = new AbortController()
  const queue = {
    claim: async () => [],
    nextDelay: async () => opts.answer(queries++),
  } as unknown as QueueDb

  await runWorker({
    queue,
    handlers: [],
    concurrency: 1,
    // Sem o aviso do banco: o mesmo que workers/agent/wake.ts faz.
    waitForWake: async (ms, pollMs) => {
      const slept = Math.min(ms, pollMs ?? BASE_MS)
      sleeps.push(slept)
      now += slept
      if (now >= horizon) controller.abort()
    },
    onBeat: () => {},
    signal: controller.signal,
    workerId: 'w-sim',
    idleMaxMs: opts.idleMaxMs,
  })
  return { queries, sleeps }
}

describe('laço da fila com relógio dublado: o recuo poupa consulta sem atrasar trabalho', () => {
  it('fila vazia: com teto, muito menos consultas no mesmo período', async () => {
    const without = await bench({ answer: () => null })
    const withBackoff = await bench({ answer: () => null, idleMaxMs: MAX_MS })

    expect(without.queries).toBeGreaterThanOrEqual(290)
    expect(withBackoff.queries).toBeLessThanOrEqual(20)
    for (const ms of withBackoff.sleeps) expect(ms).toBeLessThanOrEqual(MAX_MS)
    expect(withBackoff.sleeps.slice(0, 6)).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000])
  })

  it('com trabalho agendado, as mesmas consultas do ritmo de hoje', async () => {
    const without = await bench({ answer: () => 60 })
    const withBackoff = await bench({ answer: () => 60, idleMaxMs: MAX_MS })

    expect(withBackoff.queries).toBe(without.queries)
    for (const ms of withBackoff.sleeps) expect(ms).toBeLessThanOrEqual(BASE_MS)
  })

  it('passada com trabalho zera o recuo e a próxima espera volta ao piso', async () => {
    const { sleeps } = await bench({
      answer: (query) => (query === 3 ? 60 : null),
      idleMaxMs: MAX_MS,
      horizonMs: 30_000,
    })
    expect(sleeps.slice(0, 6)).toEqual([2_000, 4_000, 8_000, 2_000, 2_000, 4_000])
  })
})
