// Quanto o worker dorme: o tempo pedido com o aviso do banco ligado; no máximo 2 s sem ele.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWaker } from '@/workers/agent/wake'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function watch(promise: Promise<void>) {
  const state = { done: false }
  void promise.then(() => {
    state.done = true
  })
  return state
}

describe('createWaker', () => {
  it('sem o aviso do banco, olha a fila a cada 2 s', async () => {
    const waker = createWaker()
    const state = watch(waker.wait(30_000))
    await vi.advanceTimersByTimeAsync(1_999)
    expect(state.done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(state.done).toBe(true)
  })

  it('com o aviso ligado, dorme o tempo pedido; o aviso acorda antes', async () => {
    const waker = createWaker()
    waker.setListening(true)
    const full = watch(waker.wait(30_000))
    await vi.advanceTimersByTimeAsync(29_999)
    expect(full.done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(full.done).toBe(true)

    const woken = watch(waker.wait(30_000))
    waker.notify()
    await vi.advanceTimersByTimeAsync(0)
    expect(woken.done).toBe(true)
  })

  it('a espera antiga, abandonada, não rouba o aviso da nova', async () => {
    const waker = createWaker()
    waker.setListening(true)
    watch(waker.wait(10_000))
    const current = watch(waker.wait(30_000))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(current.done).toBe(false)
    waker.notify()
    await vi.advanceTimersByTimeAsync(0)
    expect(current.done).toBe(true)
  })
})

describe('createWaker: geração (soneca.ts do Deskcomm)', () => {
  it('cada aviso muda a geração, com ou sem alguém esperando', () => {
    const waker = createWaker()
    waker.setListening(true)
    const start = waker.generation()
    waker.notify()
    expect(waker.generation()).toBe(start + 1)
  })

  it('aviso sem ninguém esperando não corta a espera seguinte: quem vê é o laço', async () => {
    const waker = createWaker()
    waker.setListening(true)
    waker.notify()
    const next = watch(waker.wait(30_000))
    await vi.advanceTimersByTimeAsync(0)
    expect(next.done).toBe(false)
  })

  it('sem o aviso do banco, o recuo alonga a olhada', async () => {
    const waker = createWaker()
    const state = watch(waker.wait(30_000, 8_000))
    await vi.advanceTimersByTimeAsync(7_999)
    expect(state.done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(state.done).toBe(true)
  })
})
