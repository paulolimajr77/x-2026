// @vitest-environment jsdom
// Porte do Deskcomm (useMessagesRealtime e useConversationsRealtime): o canal certo, com o filtro
// certo, e o que cada evento pede da tela.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Refetched } from '@/hooks/realtime/useSafetyRefetch'

const mock = vi.hoisted(() => ({
  options: null as null | {
    name: string
    enabled?: boolean
    postgresChanges?: Record<string, string>
    onChange: (p: unknown) => void
  },
}))
vi.mock('@/hooks/realtime/useRealtimeChannel', () => ({
  useRealtimeChannel: (options: NonNullable<typeof mock.options>) => {
    mock.options = options
    return { status: 'subscribed', lastDelivery: { current: null } }
  },
}))

import { useConversationsRealtime } from '@/hooks/inbox/useConversationsRealtime'
import { useMessagesRealtime } from '@/hooks/inbox/useMessagesRealtime'

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const send = (p: unknown) => act(async () => mock.options!.onChange(p))
const insert = (over: Record<string, unknown> = {}) => ({
  eventType: 'INSERT',
  table: 'messages',
  new: {
    id: 'm1',
    direction: 'in',
    author_kind: 'contact',
    status: 'received',
    created_at: '2026-12-14T10:00:00+00:00',
    ...over,
  },
})
const same: Refetched = { changed: false, failed: false }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function thread(needsReload = false) {
  const calls = {
    apply: vi.fn(() => needsReload),
    reread: vi.fn(async () => same),
    onInbound: vi.fn(),
  }
  const hook = renderHook(() => useMessagesRealtime('c1', calls))
  return { ...calls, ...hook }
}

it('conversa: canal de messages filtrado pela conversa', () => {
  const { unmount } = thread()
  expect(mock.options).toMatchObject({
    name: 'messages-c1',
    postgresChanges: { event: '*', table: 'messages', filter: 'conversation_id=eq.c1' },
  })
  unmount()
})

it('conversa: recado do paciente entra sem reler e avisa a tela', async () => {
  const h = thread()
  await send(insert())
  await tick(100)
  expect(h.apply).toHaveBeenCalledTimes(1)
  expect(h.reread).not.toHaveBeenCalled()
  expect(h.onInbound).toHaveBeenCalledTimes(1)
  await send({ eventType: 'UPDATE', table: 'messages', new: insert().new })
  expect(h.onInbound).toHaveBeenCalledTimes(1)
  h.unmount()
})

it('conversa: volta do canal, payload estranho e evento que pede releitura releem uma vez', async () => {
  const h = thread(true)
  await send({ type: 'resubscribed' })
  await send({ weird: true })
  await send(insert())
  await tick(100)
  expect(h.reread).toHaveBeenCalledTimes(1)
  h.unmount()
})

it('conversa: a releitura de segurança roda a cada 45 s', async () => {
  const h = thread()
  await tick(45_000)
  expect(h.reread).toHaveBeenCalledTimes(1)
  h.unmount()
})

function list(resolved: boolean) {
  const calls = {
    apply: vi.fn(() => resolved),
    reload: vi.fn(async () => {}),
    check: vi.fn(async () => same),
    onEvent: vi.fn(),
  }
  const hook = renderHook(() => useConversationsRealtime('org1', calls))
  return { ...calls, ...hook }
}

it('lista: canal de conversations filtrado pela clínica', () => {
  const h = list(true)
  expect(mock.options).toMatchObject({
    name: 'inbox-org1',
    postgresChanges: { event: '*', table: 'conversations', filter: 'organization_id=eq.org1' },
  })
  h.unmount()
})

it('lista: o que entra no lugar não relê, mas o selo e o cabeçalho são avisados', async () => {
  const h = list(true)
  await send({ eventType: 'UPDATE' })
  await tick(5000)
  expect(h.reload).not.toHaveBeenCalled()
  expect(h.onEvent).toHaveBeenCalledTimes(1)
  h.unmount()
})

it('lista: rajada que não se resolve no lugar vira uma releitura em 1,5 s', async () => {
  const h = list(false)
  for (let i = 0; i < 4; i++) await send({ eventType: 'INSERT' })
  await tick(1499)
  expect(h.reload).not.toHaveBeenCalled()
  await tick(1)
  expect(h.reload).toHaveBeenCalledTimes(1)
  h.unmount()
})

it('lista: fechada a tela, nada mais relê', async () => {
  const h = list(false)
  await send({ eventType: 'INSERT' })
  h.unmount()
  await tick(60_000)
  expect(h.reload).not.toHaveBeenCalled()
  expect(h.check).not.toHaveBeenCalled()
})
