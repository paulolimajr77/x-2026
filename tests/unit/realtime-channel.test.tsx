// @vitest-environment jsdom
// Porte do Deskcomm (realtime-bootstrap, realtime-retomada-sem-timer-orfao e realtime-reconecta):
// o canal só nasce com o token, volta sozinho quando cai e não deixa timer órfão.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

type Status = (s: string) => void
const mock = vi.hoisted(() => ({
  prepare: vi.fn(),
  channel: vi.fn(),
  remove: vi.fn(),
  on: vi.fn(),
  status: [] as ((s: string) => void)[],
  payload: [] as ((p: unknown) => void)[],
}))
vi.mock('@/lib/supabase/browser', () => ({
  prepareRealtimeAuthentication: mock.prepare,
  createClient: () => ({ channel: mock.channel, removeChannel: mock.remove }),
}))

import { useRealtimeChannel } from '@/hooks/realtime/useRealtimeChannel'

const CHANGES = { event: '*', table: 'messages', filter: 'conversation_id=eq.c1' } as const

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mock.status = []
  mock.payload = []
  mock.prepare.mockResolvedValue(undefined)
  mock.channel.mockImplementation(() => {
    const index = mock.status.length
    mock.status.push(() => {})
    const channel = {
      index,
      on: vi.fn((type: string, filter: unknown, handler: (p: unknown) => void) => {
        mock.on(type, filter)
        mock.payload[index] = handler
        return channel
      }),
      subscribe: vi.fn((cb: Status) => {
        mock.status[index] = cb
        return channel
      }),
    }
    return channel
  })
  // Calibrado contra a biblioteca real: remover dispara CLOSED antes de retornar.
  mock.remove.mockImplementation((c: { index: number }) => {
    mock.status[c.index]?.('CLOSED')
    return Promise.resolve('ok')
  })
})
afterEach(() => vi.useRealTimers())

const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const mount = (onChange: (p: unknown) => void = () => {}, name = 'messages-c1') =>
  renderHook(
    (props: { name: string }) =>
      useRealtimeChannel({ name: props.name, postgresChanges: CHANGES, onChange }),
    { initialProps: { name } },
  )

it('nenhum canal nasce antes de o token estar pronto', async () => {
  let release!: () => void
  mock.prepare.mockReturnValue(new Promise<void>((r) => (release = r)))
  const { unmount } = mount()
  await tick()
  expect(mock.channel).not.toHaveBeenCalled()
  await act(async () => release())
  expect(mock.channel).toHaveBeenCalledTimes(1)
  expect(mock.on).toHaveBeenCalledWith('postgres_changes', { schema: 'public', ...CHANGES })
  unmount()
})

it('token que chega depois de a tela fechar nunca assina', async () => {
  let release!: () => void
  mock.prepare.mockReturnValue(new Promise<void>((r) => (release = r)))
  const { unmount } = mount()
  unmount()
  await act(async () => release())
  expect(mock.channel).not.toHaveBeenCalled()
})

it('sem token não entra como anônimo e tenta de novo com espera crescente', async () => {
  mock.prepare.mockRejectedValueOnce(new Error('sem token')).mockRejectedValueOnce(new Error('x'))
  const { result, unmount } = mount()
  await tick()
  expect(result.current.status).toBe('channel_error')
  await tick(1000)
  expect(mock.prepare).toHaveBeenCalledTimes(2)
  await tick(1999)
  expect(mock.prepare).toHaveBeenCalledTimes(2)
  await tick(1)
  expect(mock.channel).toHaveBeenCalledTimes(1)
  unmount()
})

it('a espera entre tentativas tem teto de 30 s', async () => {
  mock.prepare.mockRejectedValue(new Error('fora'))
  const { unmount } = mount()
  // 1 + 2 + 4 + 8 + 16 = 31 s até a 6ª tentativa; daí em diante, de 30 em 30 s.
  await tick(31_000)
  expect(mock.prepare).toHaveBeenCalledTimes(6)
  await tick(30_000)
  expect(mock.prepare).toHaveBeenCalledTimes(7)
  unmount()
})

it.each(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'])(
  '%s: canal NOVO, "resubscribed" uma vez só e nenhum timer órfão',
  async (failure) => {
    const got: unknown[] = []
    const { result, unmount } = mount((p) => got.push(p))
    await tick()
    await act(async () => mock.status[0]!('SUBSCRIBED'))
    expect(got).toEqual([]) // a primeira assinatura não pede releitura
    await act(async () => mock.status[0]!(failure))
    await tick(1000)
    expect(mock.channel).toHaveBeenCalledTimes(2)
    expect(mock.channel.mock.calls[1]![0]).not.toBe(mock.channel.mock.calls[0]![0])
    await act(async () => mock.status[1]!('SUBSCRIBED'))
    expect(got).toEqual([{ type: 'resubscribed' }])
    expect(result.current.status).toBe('subscribed')
    // O canal velho que responde tarde não derruba o novo.
    await act(async () => mock.status[0]!('CHANNEL_ERROR'))
    await tick(60_000)
    expect(mock.channel).toHaveBeenCalledTimes(2)
    expect(mock.remove).toHaveBeenCalledTimes(1)
    unmount()
  },
)

it('entrega o evento e carimba a hora da entrega', async () => {
  const got: unknown[] = []
  const { result, unmount } = mount((p) => got.push(p))
  await tick()
  expect(result.current.lastDelivery.current).toBeNull()
  await act(async () => mock.payload[0]!({ eventType: 'INSERT' }))
  expect(got).toEqual([{ eventType: 'INSERT' }])
  expect(result.current.lastDelivery.current).toBe(Date.now())
  unmount()
})

it('trocar de conversa remove o canal anterior e não deixa retomada', async () => {
  const { rerender, unmount } = mount()
  await tick()
  rerender({ name: 'messages-c2' })
  await tick()
  expect(mock.remove).toHaveBeenCalledTimes(1)
  expect(mock.channel.mock.calls[1]![0]).toContain('messages-c2')
  await tick(60_000)
  expect(mock.channel).toHaveBeenCalledTimes(2)
  unmount()
  await tick(60_000)
  expect(mock.channel).toHaveBeenCalledTimes(2)
})

it('fechar a tela no meio da espera cancela a nova tentativa', async () => {
  const { unmount } = mount()
  await tick()
  await act(async () => mock.status[0]!('CHANNEL_ERROR'))
  unmount()
  expect(vi.getTimerCount()).toBe(0)
})

// O SDK devolve o canal que ainda está saindo quando o nome se repete (e esse não entrega).
it('duas quedas seguidas nunca repetem o nome do canal', async () => {
  const { unmount } = mount()
  await tick()
  for (let fall = 0; fall < 2; fall++) {
    await act(async () => mock.status.at(-1)!('SUBSCRIBED'))
    await act(async () => mock.status.at(-1)!('CHANNEL_ERROR'))
    await tick(1000)
  }
  await act(async () => mock.status.at(-1)!('SUBSCRIBED'))
  await act(async () => mock.status.at(-1)!('CHANNEL_ERROR'))
  await tick(1000)
  const names = mock.channel.mock.calls.map((c) => c[0])
  expect(names).toHaveLength(4)
  expect(new Set(names).size).toBe(names.length)
  unmount()
})
