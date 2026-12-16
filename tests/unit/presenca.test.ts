// "Digitando…" (porte de lib/messaging/presenca.ts do Deskcomm): só a IA e a automação mostram,
// com o indicador do agente ligado, e a falha dele não segura o envio.
import { describe, expect, it, vi } from 'vitest'
import { createTyping } from '@/lib/channels/presenca'
import type { ChannelAdapter, ChannelRuntime } from '@/lib/channels/types'

const runtime = { id: 'ch-1' } as ChannelRuntime
const to = { kind: 'phone', value: '+351910000001' } as const

function calls(authorKind: string, typingIndicator: boolean) {
  const setTyping = vi.fn(async () => {})
  const typing = createTyping({ setTyping } as unknown as ChannelAdapter, {
    authorKind,
    typingIndicator,
  })
  return typing(runtime, to, true).then(() => setTyping.mock.calls.length)
}

describe('createTyping', () => {
  it.each([
    ['agent', true, 1],
    ['automation', true, 1],
    ['user', true, 0],
    ['agent', false, 0],
  ])('%s com indicador %s: %i chamada(s)', async (author, on, expected) => {
    await expect(calls(author, on)).resolves.toBe(expected)
  })

  it('falha do canal não lança; canal sem setTyping é no-op', async () => {
    const message = { authorKind: 'agent', typingIndicator: true }
    const failing = { setTyping: async () => Promise.reject(new Error('x')) }
    for (const adapter of [failing as unknown as ChannelAdapter, {} as ChannelAdapter, undefined]) {
      await expect(createTyping(adapter, message)(runtime, to, true)).resolves.toBeUndefined()
    }
  })
})
