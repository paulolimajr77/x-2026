// Registro dos adaptadores de canal. Sem adaptador real nesta tarefa (a 2.2 traz o WAHA).
// CHANNEL_TRANSPORT=fake (SÓ testes): o envio não sai; grava em CHANNEL_OUTBOX_FILE.
// Recusado em produção, salvo CHANNEL_ALLOW_FAKE_IN_PRODUCTION=1 (só a config do E2E do CI).
import { appendFileSync } from 'node:fs'
import type { ChannelAdapter, ChannelKind } from './types'

const adapters = new Map<ChannelKind, ChannelAdapter>()
let fakeCounter = 0

export function registerAdapter(adapter: ChannelAdapter): void {
  adapters.set(adapter.kind, adapter)
}

export function resetAdaptersForTest(): void {
  adapters.clear()
  fakeCounter = 0
}

function fake(adapter: ChannelAdapter): ChannelAdapter {
  return {
    ...adapter,
    async sendText(runtime, to, text) {
      const file = process.env.CHANNEL_OUTBOX_FILE || '.channel-outbox.jsonl'
      appendFileSync(
        file,
        JSON.stringify({
          at: new Date().toISOString(),
          channelId: runtime.id,
          to: to.value,
          text,
        }) + '\n',
      )
      fakeCounter += 1
      return { externalId: `fake-${fakeCounter}` }
    },
    // "digitando…" também não sai em teste.
    setTyping: undefined,
  }
}

export function getAdapter(kind: ChannelKind): ChannelAdapter | undefined {
  const useFake = process.env.CHANNEL_TRANSPORT === 'fake'
  if (
    useFake &&
    process.env.NODE_ENV === 'production' &&
    process.env.CHANNEL_ALLOW_FAKE_IN_PRODUCTION !== '1'
  ) {
    throw new Error('CHANNEL_TRANSPORT=fake não é permitido em produção')
  }
  const adapter = adapters.get(kind)
  return adapter && useFake ? fake(adapter) : adapter
}
