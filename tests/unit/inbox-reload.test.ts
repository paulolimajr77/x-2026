// Porte do Deskcomm (recargaDasConversas e contagens-seguem-o-evento): a rajada de eventos vira
// uma releitura, e a que já está em voo nunca é atropelada.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createReloader } from '@/lib/inbox/reload'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)

function slow() {
  const done: (() => void)[] = []
  const run = vi.fn(() => new Promise<void>((r) => done.push(r)))
  return { run, done }
}

it('a rajada vira uma releitura só, depois da janela', async () => {
  const run = vi.fn(async () => {})
  const reloader = createReloader(run, 1500)
  for (let i = 0; i < 5; i++) reloader.request()
  await tick(1499)
  expect(run).not.toHaveBeenCalled()
  await tick(1)
  expect(run).toHaveBeenCalledTimes(1)
  reloader.request()
  await tick(1500)
  expect(run).toHaveBeenCalledTimes(2)
})

it('com releitura em voo, espera terminar e relê de novo', async () => {
  const { run, done } = slow()
  const reloader = createReloader(run, 100)
  reloader.request()
  await tick(100)
  reloader.request()
  await tick(500)
  expect(run).toHaveBeenCalledTimes(1)
  done[0]!()
  await tick(100)
  expect(run).toHaveBeenCalledTimes(2)
})

it('evento aplicado com releitura em voo (touch) pede outra, porque a resposta é velha', async () => {
  const { run, done } = slow()
  const reloader = createReloader(run, 0)
  reloader.touch() // nada em voo: não pede nada
  await tick(10)
  expect(run).not.toHaveBeenCalled()
  reloader.request()
  await tick(0)
  reloader.touch()
  done[0]!()
  await tick(10)
  expect(run).toHaveBeenCalledTimes(2)
})

it('releitura que falha não trava as próximas', async () => {
  const run = vi.fn(async () => {
    throw new Error('rede')
  })
  const reloader = createReloader(run, 10)
  reloader.request()
  await tick(10)
  reloader.request()
  await tick(10)
  expect(run).toHaveBeenCalledTimes(2)
})

it('cancelar derruba a agendada e a pendente', async () => {
  const { run, done } = slow()
  const reloader = createReloader(run, 10)
  reloader.request()
  reloader.cancel()
  await tick(100)
  expect(run).not.toHaveBeenCalled()
  reloader.request()
  await tick(10)
  reloader.touch()
  reloader.cancel()
  done[0]!()
  await tick(100)
  expect(run).toHaveBeenCalledTimes(1)
})

it('now() com uma em voo devolve essa mesma, e relê depois', async () => {
  const { run, done } = slow()
  const reloader = createReloader(run, 10)
  const first = reloader.now()
  expect(reloader.now()).toBe(first)
  done[0]!()
  await tick(10)
  expect(run).toHaveBeenCalledTimes(2)
})
