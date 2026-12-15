// @vitest-environment jsdom
// Pausa que vence com a tela aberta: nada é gravado no banco, então um relógio da tela redesenha.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePauseClock } from '@/hooks/inbox/usePauseClock'

const NOW = new Date('2026-12-15T12:00:00Z')
const inMinutes = (n: number) => new Date(NOW.getTime() + n * 60_000).toISOString()

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

describe('relógio da pausa', () => {
  it('anda quando vence a menor pausa e avisa; depois espera a seguinte', () => {
    const expired = vi.fn()
    const untils = [inMinutes(30), null, inMinutes(120)]
    const { result } = renderHook(() => usePauseClock(untils, expired))
    act(() => vi.advanceTimersByTime(29 * 60_000))
    expect(expired).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(61_000))
    expect(expired).toHaveBeenCalledTimes(1)
    expect(result.current.getTime()).toBeGreaterThanOrEqual(Date.parse(untils[0]!))
    act(() => vi.advanceTimersByTime(90 * 60_000))
    expect(expired).toHaveBeenCalledTimes(2)
  })

  it('pausa vencida, ausente ou ilegível não arma nada', () => {
    const expired = vi.fn()
    renderHook(() => usePauseClock([inMinutes(-5), null, 'x'], expired))
    act(() => vi.advanceTimersByTime(48 * 3_600_000))
    expect(expired).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('pausa muito longa torna a armar até vencer', () => {
    const expired = vi.fn()
    renderHook(() => usePauseClock([inMinutes(30 * 60)], expired))
    act(() => vi.advanceTimersByTime(24 * 3_600_000 + 1000))
    expect(expired).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(6 * 3_600_000))
    expect(expired).toHaveBeenCalledTimes(1)
  })

  it('tela aberta desde ontem: a pausa que chega é contada a partir de agora', () => {
    const { result, rerender } = renderHook(({ u }) => usePauseClock(u), {
      initialProps: { u: [] as string[] },
    })
    act(() => vi.advanceTimersByTime(24 * 3_600_000))
    rerender({ u: [inMinutes(24 * 60 + 30)] })
    act(() => vi.advanceTimersByTime(1))
    expect(result.current.getTime()).toBeGreaterThanOrEqual(NOW.getTime() + 24 * 3_600_000)
  })

  it('com pausa em curso o relógio anda a cada minuto (virada do dia)', () => {
    const { result } = renderHook(() => usePauseClock([inMinutes(120)]))
    act(() => vi.advanceTimersByTime(61_000))
    expect(result.current.getTime()).toBeGreaterThanOrEqual(NOW.getTime() + 60_000)
  })

  it('linha nova com pausa mais cedo rearma', () => {
    const expired = vi.fn()
    const { rerender } = renderHook(({ u }) => usePauseClock(u, expired), {
      initialProps: { u: [inMinutes(120)] },
    })
    rerender({ u: [inMinutes(120), inMinutes(30)] })
    act(() => vi.advanceTimersByTime(31 * 60_000))
    expect(expired).toHaveBeenCalledTimes(1)
  })
})
