// @vitest-environment jsdom
// Porte do Deskcomm (useRefetchDeSeguranca): 45 s, só com a aba visível, na hora ao voltar,
// espera o dobro no erro (teto de 5 min) e conta o que o canal perdeu.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useSafetyRefetch, type Refetched } from '@/hooks/realtime/useSafetyRefetch'

let visibility: DocumentVisibilityState = 'visible'
const setVisibility = (value: DocumentVisibilityState) => {
  visibility = value
  document.dispatchEvent(new Event('visibilitychange'))
}
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const same: Refetched = { changed: false, failed: false }

beforeEach(() => {
  vi.useFakeTimers()
  visibility = 'visible'
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  })
})
afterEach(() => vi.useRealTimers())

function mount(
  refetch: () => Promise<Refetched>,
  lastDelivery = { current: null as number | null },
) {
  return renderHook(() => useSafetyRefetch({ refetch, lastDelivery }))
}

it('confere a cada 45 s com a aba visível', async () => {
  const refetch = vi.fn().mockResolvedValue(same)
  const { unmount } = mount(refetch)
  await tick(44_999)
  expect(refetch).not.toHaveBeenCalled()
  await tick(1)
  expect(refetch).toHaveBeenCalledTimes(1)
  await tick(90_000)
  expect(refetch).toHaveBeenCalledTimes(3)
  unmount()
})

it('aba oculta não confere; ao voltar, confere na hora', async () => {
  const refetch = vi.fn().mockResolvedValue(same)
  const { unmount } = mount(refetch)
  setVisibility('hidden')
  await tick(200_000)
  expect(refetch).not.toHaveBeenCalled()
  await act(async () => setVisibility('visible'))
  expect(refetch).toHaveBeenCalledTimes(1)
  unmount()
  await act(async () => setVisibility('visible'))
  await tick(90_000)
  expect(refetch).toHaveBeenCalledTimes(1)
})

it('no erro a espera dobra, com teto de 5 min, e volta ao normal quando responde', async () => {
  const refetch = vi.fn().mockRejectedValue(new Error('fora'))
  const { unmount } = mount(refetch)
  await tick(45_000) // 1ª
  await tick(89_999)
  expect(refetch).toHaveBeenCalledTimes(1)
  await tick(1) // 2ª (90 s)
  await tick(180_000) // 3ª (180 s)
  await tick(300_000) // 4ª (teto)
  expect(refetch).toHaveBeenCalledTimes(4)
  refetch.mockResolvedValue({ changed: false, failed: true })
  await tick(300_000) // 5ª: resposta de erro também conta como falha
  refetch.mockResolvedValue(same)
  await tick(300_000) // 6ª
  await tick(45_000) // 7ª já no intervalo normal
  expect(refetch).toHaveBeenCalledTimes(7)
  unmount()
})

it('conferência em voo não é atropelada', async () => {
  let release!: (v: Refetched) => void
  const refetch = vi.fn(() => new Promise<Refetched>((r) => (release = r)))
  const { unmount } = mount(refetch)
  await tick(45_000)
  await act(async () => setVisibility('visible'))
  await tick(200_000)
  expect(refetch).toHaveBeenCalledTimes(1)
  await act(async () => release(same))
  unmount()
})

it('mudança que o canal não trouxe é divergência; a que ele trouxe, não', async () => {
  const delivery = { current: null as number | null }
  const refetch = vi.fn().mockResolvedValue({ changed: true, failed: false })
  const { result, unmount } = mount(refetch, delivery)
  await tick(45_000)
  expect(result.current.divergences).toBe(1)
  await tick(10)
  delivery.current = Date.now()
  await tick(44_990)
  expect(refetch).toHaveBeenCalledTimes(2)
  expect(result.current.divergences).toBe(1)
  refetch.mockResolvedValue(same)
  await tick(45_000)
  expect(result.current.divergences).toBe(1)
  unmount()
})
