// Desligamento e boot do worker. Porte de prazo-do-shutdown-comeca-no-sinal.test.ts do Deskcomm
// (4e3f6b12b4): o relógio arma no SINAL e cabe no stop_grace_period do compose.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { armShutdown, hasSchema, SHUTDOWN_MS } from '@/workers/agent/boot'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('prazo do desligamento', () => {
  it('arma no sinal: com o laço preso, sai com código 1 no prazo', async () => {
    const controller = new AbortController()
    const exit = vi.fn()
    armShutdown(controller, exit)
    expect(controller.signal.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(SHUTDOWN_MS - 1)
    expect(exit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(exit).toHaveBeenCalledWith(1)
  })

  it('o compose dá mais tempo que o prazo interno', () => {
    const compose = readFileSync('deploy/compose.yml', 'utf8')
    const worker = compose.slice(compose.indexOf('container_name: clinic-ai-worker'))
    const grace = Number(/stop_grace_period: (\d+)s/.exec(worker)?.[1])
    expect(grace * 1000).toBeGreaterThan(SHUTDOWN_MS)
  })

  it('o worker espera a fila e o agendador', () => {
    const main = readFileSync('workers/agent/main.ts', 'utf8')
    expect(main).toMatch(/await Promise\.all\(\[\s*runWorker\(/)
    expect(main).toContain('runCronLoop(')
  })
})

describe('boot', () => {
  const clientWith = (error: unknown) =>
    ({ rpc: vi.fn(async () => ({ data: [], error })) }) as unknown as AppSupabaseClient

  it('sem a função do agendador no banco, o esquema está ausente', async () => {
    await expect(hasSchema(clientWith({ code: 'PGRST202' }))).resolves.toBe(false)
  })

  it('função presente, ou banco fora do ar, não derruba o boot', async () => {
    await expect(hasSchema(clientWith(null))).resolves.toBe(true)
    await expect(hasSchema(clientWith({ code: '08006' }))).resolves.toBe(true)
  })
})

describe('o que o processo precisa em produção (2.8r)', () => {
  const compose = readFileSync('deploy/compose.yml', 'utf8')
  const worker = compose.slice(compose.indexOf('container_name: clinic-ai-worker'))

  it.each(['QUEUE_LEASE_MAX_MS', 'QUEUE_IDLE_MAX_INTERVAL_MS'])('%s chega ao contêiner', (name) => {
    expect(worker).toContain(`${name}: \${${name}:-}`)
  })

  it('no sinal, a espera pendente é encerrada: ocioso, o processo sai sem o exit(1)', () => {
    const main = readFileSync('workers/agent/main.ts', 'utf8')
    expect(main).toMatch(/armShutdown\([^\n]*\n\s*waker\.notify\(\)/)
  })
})
