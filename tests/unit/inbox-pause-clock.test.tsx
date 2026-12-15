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

  it('pausa muito longa arma no máximo 24 h e torna a armar', () => {
    const expired = vi.fn()
    renderHook(() => usePauseClock([inMinutes(30 * 60)], expired))
    act(() => vi.advanceTimersByTime(24 * 3_600_000 + 1000))
    expect(expired).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(6 * 3_600_000))
    expect(expired).toHaveBeenCalledTimes(1)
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
