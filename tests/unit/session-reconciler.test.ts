// Vigia das sessões (porte de tests/unit/session-reconciler.test.ts do Deskcomm).
import { describe, expect, it, vi } from 'vitest'
import {
  reconcileSessions,
  type VigiaChannel,
  type VigiaDeps,
} from '@/lib/channels/session-reconciler'
import type { WahaSessionState } from '@/lib/channels/waha-client'

const now = Date.parse('2026-12-12T12:00:00.000Z')
const iso = (msAgo: number) => new Date(now - msAgo).toISOString()
const channel = (extra: Partial<VigiaChannel> = {}) =>
  ({
    channel_id: 'ch-1',
    server_id: 'srv-1',
    session: 's1',
    status: 'connected',
    phone_e164: '+351910000001',
    starting_since: null,
    health_restarts: 0,
    restricted_at: null,
    ...extra,
  }) as VigiaChannel
const session = (status: string, extra: Partial<WahaSessionState> = {}): WahaSessionState => ({
  name: 's1',
  status,
  me: { id: '351910000001@c.us' },
  config: {},
  ...extra,
})

async function run(
  channels: VigiaChannel[],
  sessions: WahaSessionState[] | Error,
  { claimed = true, proxy = null as ReturnType<VigiaDeps['proxy']> } = {},
) {
  const client = {
    listSessions: vi.fn(async () => {
      if (sessions instanceof Error) throw sessions
      return sessions
    }),
    start: vi.fn(async () => {}),
    restart: vi.fn(async () => {}),
    updateSessionConfig: vi.fn(async () => {}),
  }
  const deps = {
    client: vi.fn(() => client),
    proxy: () => proxy,
    claim: vi.fn(async () => claimed),
    restrict: vi.fn(async () => {}),
    update: vi.fn<VigiaDeps['update']>(async () => {}),
  }
  const log = vi.fn()
  await reconcileSessions(deps, channels, { log, now })
  return { client, deps, log, fields: deps.update.mock.calls[0]?.[1] }
}

describe('vigia das sessões', () => {
  it('tudo igual: não grava nada', async () => {
    const { deps } = await run([channel()], [session('WORKING')])
    expect(deps.update).not.toHaveBeenCalled()
    expect(deps.restrict).not.toHaveBeenCalled()
  })

  it('um pedido de sessões por servidor', async () => {
    const two = [channel(), channel({ channel_id: 'ch-2', session: 's2' })]
    const { client } = await run(two, [session('WORKING')])
    expect(client.listSessions).toHaveBeenCalledTimes(1)
  })

  it('WAHA mudo: quem parecia no ar passa a desligado, erro fica', async () => {
    const channels = [channel(), channel({ channel_id: 'ch-2', status: 'error' })]
    const { deps, client } = await run(channels, new Error('down'))
    expect(deps.update.mock.calls).toEqual([
      ['ch-1', { status: 'disconnected', last_status_at: iso(0) }],
    ])
    expect(client.start).not.toHaveBeenCalled()
  })

  it('sessão que sumiu do servidor: desligado', async () => {
    const { fields } = await run([channel()], [])
    expect(fields).toMatchObject({ status: 'disconnected' })
  })

  it.each([
    ['FAILED', 'error'],
    ['SCAN_QR_CODE', 'connecting'],
    ['PASSKEY_REQUIRED', 'connecting'],
  ])('%s vira %s, sem religar', async (waha, status) => {
    const { fields, client } = await run([channel()], [session(waha)])
    expect(fields).toMatchObject({ status })
    expect(client.start).not.toHaveBeenCalled()
  })

  it.each(['SCAN_QR_CODE', 'STOPPED', 'FAILED'])(
    '%s zera a contagem da sessão presa',
    async (waha) => {
      const stuck = channel({ status: 'connecting', starting_since: iso(1000), health_restarts: 2 })
      const { fields } = await run([stuck], [session(waha)])
      expect(fields).toMatchObject({ starting_since: null, health_restarts: 0 })
    },
  )

  it('STOPPED: religa', async () => {
    const { client, fields } = await run([channel()], [session('STOPPED')])
    expect(client.start).toHaveBeenCalledWith('s1')
    expect(client.updateSessionConfig).not.toHaveBeenCalled()
    expect(fields).toMatchObject({ status: 'connecting' })
  })

  it('STOPPED com proxy diferente: acerta a config antes de religar', async () => {
    const proxy = { scheme: 'http', servidor: 'p:1', usuario: null, senha: null }
    const { client } = await run([channel()], [session('STOPPED')], { proxy })
    expect(client.updateSessionConfig).toHaveBeenCalledWith('s1', {
      proxy: { scheme: 'http', server: 'p:1' },
    })
    expect(client.start).toHaveBeenCalled()
  })

  it('sem a vez (outro já reiniciou): não toca na sessão', async () => {
    const stuck = channel({ status: 'connecting', starting_since: iso(600_000) })
    for (const waha of ['STOPPED', 'STARTING']) {
      const { client } = await run([stuck], [session(waha)], { claimed: false })
      expect(client.start).not.toHaveBeenCalled()
      expect(client.restart).not.toHaveBeenCalled()
    }
  })

  it('STARTING pela primeira vez: só marca a hora', async () => {
    const { client, fields } = await run([channel({ status: 'connecting' })], [session('STARTING')])
    expect(client.restart).not.toHaveBeenCalled()
    expect(fields).toEqual({ starting_since: iso(0) })
  })

  it('preso há 5 min: reinicia e conta', async () => {
    const stuck = channel({ status: 'connecting', starting_since: iso(300_000) })
    const { client, fields } = await run([stuck], [session('STARTING')])
    expect(client.restart).toHaveBeenCalledWith('s1')
    expect(fields).toEqual({ starting_since: iso(0), health_restarts: 1 })
  })

  it('preso depois de 3 reinícios: erro, sem reiniciar', async () => {
    const stuck = channel({
      status: 'connecting',
      starting_since: iso(300_000),
      health_restarts: 3,
    })
    const { client, fields } = await run([stuck], [session('STARTING')])
    expect(client.restart).not.toHaveBeenCalled()
    expect(fields).toMatchObject({ status: 'error' })
    expect(fields).not.toHaveProperty('health_restarts')
  })

  it('voltou: zera a contagem', async () => {
    const back = channel({ status: 'error', starting_since: iso(1000), health_restarts: 3 })
    const { fields } = await run([back], [session('WORKING')])
    expect(fields).toMatchObject({ status: 'connected', starting_since: null, health_restarts: 0 })
  })

  const restricted = { id: '351910000001@c.us', reachoutTimelock: { isActive: true } }
  const clean = { id: '351910000001@c.us', reachoutTimelock: { isActive: false } }

  it.each([
    ['restrito sem marca: marca', restricted, null, ['ch-1', '463']],
    ['marca recente: não regrava', restricted, iso(60_000), null],
    ['marca de 1 h: renova', restricted, iso(3_600_000), ['ch-1', '463']],
    ['medido limpo: limpa', clean, iso(60_000), ['ch-1', null]],
    ['sem medida: não limpa', { id: '351910000001@c.us' }, iso(60_000), null],
  ])('%s', async (_, me, restricted_at, expected) => {
    const marked = channel({ restricted_at: restricted_at as string })
    const { deps } = await run([marked], [session('WORKING', { me })])
    expect(deps.restrict.mock.calls).toEqual(expected ? [expected] : [])
  })

  it('a falha de um canal não impede o seguinte', async () => {
    const client = {
      listSessions: async () => [session('STOPPED'), session('STOPPED', { name: 's2' })],
      start: vi.fn(async (name: string) => {
        if (name === 's1') throw new Error('x')
      }),
      restart: vi.fn(),
      updateSessionConfig: vi.fn(),
    }
    const update = vi.fn(async () => {})
    const log = vi.fn()
    await reconcileSessions(
      {
        client: () => client,
        proxy: () => null,
        claim: async () => true,
        restrict: vi.fn(),
        update,
      },
      [channel(), channel({ channel_id: 'ch-2', session: 's2' })],
      { log, now },
    )
    expect(log).toHaveBeenCalledWith({ event: 'channel_reconcile_failed', channel_id: 'ch-1' })
    expect(update).toHaveBeenCalledWith('ch-2', expect.objectContaining({ status: 'connecting' }))
    // O que falhou fica "desligado" no banco: os envios dele esperam.
    expect(update).toHaveBeenCalledWith('ch-1', expect.objectContaining({ status: 'disconnected' }))
  })
})
