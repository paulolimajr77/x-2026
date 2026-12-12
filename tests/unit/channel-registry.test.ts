import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChannelAdapter, ChannelRuntime } from '@/lib/channels/types'
import { getAdapter, registerAdapter, resetAdaptersForTest } from '@/lib/channels/registry'

const RUNTIME: ChannelRuntime = {
  id: 'ch-1',
  organizationId: 'org-a',
  kind: 'whatsapp_waha',
  phoneE164: null,
  config: {},
  secret: null,
}

function fakeAdapter(sendText = vi.fn(async () => ({ externalId: 'real-1' }))): ChannelAdapter {
  return {
    kind: 'whatsapp_waha',
    verify: () => true,
    parse: () => [],
    sendText,
  }
}

const KEYS = [
  'CHANNEL_TRANSPORT',
  'CHANNEL_OUTBOX_FILE',
  'CHANNEL_ALLOW_FAKE_IN_PRODUCTION',
  'NODE_ENV',
] as const

describe('registry de adaptadores', () => {
  const saved: Record<string, string | undefined> = {}
  let dir: string

  beforeEach(() => {
    for (const k of KEYS) saved[k] = process.env[k]
    for (const k of KEYS) delete (process.env as Record<string, string | undefined>)[k]
    resetAdaptersForTest()
    dir = mkdtempSync(join(tmpdir(), 'channel-outbox-'))
  })

  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete (process.env as Record<string, string | undefined>)[k]
      else (process.env as Record<string, string | undefined>)[k] = saved[k]
    }
    resetAdaptersForTest()
    rmSync(dir, { recursive: true, force: true })
  })

  it('o adaptador registrado volta; kind não registrado é undefined', () => {
    const a = fakeAdapter()
    registerAdapter(a)
    expect(getAdapter('whatsapp_waha')).toBe(a)
    expect(getAdapter('telegram')).toBeUndefined()
  })

  it('resetAdaptersForTest limpa o registro', () => {
    registerAdapter(fakeAdapter())
    resetAdaptersForTest()
    expect(getAdapter('whatsapp_waha')).toBeUndefined()
  })

  it('sem modo fake, sendText é o do adaptador', async () => {
    const send = vi.fn(async () => ({ externalId: 'real-1' }))
    registerAdapter(fakeAdapter(send))
    const out = await getAdapter('whatsapp_waha')!.sendText(
      RUNTIME,
      { kind: 'phone', value: '+351910000001' },
      'oi',
    )
    expect(out).toEqual({ externalId: 'real-1' })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('CHANNEL_TRANSPORT=fake: não chama o sendText original e grava no arquivo', async () => {
    const file = join(dir, 'outbox.jsonl')
    process.env.CHANNEL_TRANSPORT = 'fake'
    process.env.CHANNEL_OUTBOX_FILE = file
    const send = vi.fn(async () => ({ externalId: 'real-1' }))
    registerAdapter(fakeAdapter(send))
    const a = getAdapter('whatsapp_waha')!
    const r1 = await a.sendText(RUNTIME, { kind: 'phone', value: '+351910000001' }, 'primeira')
    const r2 = await a.sendText(RUNTIME, { kind: 'phone', value: '+351910000002' }, 'segunda')
    expect(send).not.toHaveBeenCalled()
    expect(r1.externalId).toMatch(/^fake-\d+$/)
    expect(r2.externalId).toMatch(/^fake-\d+$/)
    expect(r2.externalId).not.toBe(r1.externalId)
    const lines = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({ to: '+351910000001', text: 'primeira', channelId: 'ch-1' })
    expect(typeof lines[0].at).toBe('string')
    expect(lines[1]).toMatchObject({ to: '+351910000002', text: 'segunda' })
  })

  it('produção + fake: getAdapter lança', () => {
    ;(process.env as Record<string, string>).NODE_ENV = 'production'
    process.env.CHANNEL_TRANSPORT = 'fake'
    registerAdapter(fakeAdapter())
    expect(() => getAdapter('whatsapp_waha')).toThrow(Error)
  })

  it('produção + fake com CHANNEL_ALLOW_FAKE_IN_PRODUCTION=1: não lança', () => {
    ;(process.env as Record<string, string>).NODE_ENV = 'production'
    process.env.CHANNEL_TRANSPORT = 'fake'
    process.env.CHANNEL_ALLOW_FAKE_IN_PRODUCTION = '1'
    process.env.CHANNEL_OUTBOX_FILE = join(dir, 'o.jsonl')
    registerAdapter(fakeAdapter())
    expect(() => getAdapter('whatsapp_waha')).not.toThrow()
  })

  it('produção sem fake: não lança', () => {
    ;(process.env as Record<string, string>).NODE_ENV = 'production'
    registerAdapter(fakeAdapter())
    expect(() => getAdapter('whatsapp_waha')).not.toThrow()
  })
})
