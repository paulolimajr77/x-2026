// Job send_message: quando envia, quando adia, quando recusa, e nunca enviar duas vezes.
import { describe, expect, it, vi } from 'vitest'
import type { ChannelDb, OutboundRow } from '@/lib/channels/db'
import type { ChannelAdapter } from '@/lib/channels/types'
import { createSendMessageHandler } from '@/workers/agent/handlers/send-message'

const ID = 'a0000000-0000-4000-8000-000000000001'
const TEXT = 'Primeiro parágrafo da resposta.\n\nSegundo parágrafo da resposta.'
const NOON = new Date('2026-12-14T12:00:00Z') // segunda, Lisboa = UTC
const DAWN = new Date('2026-12-14T06:00:00Z')

const ROW: OutboundRow = {
  id: ID,
  organizationId: 'org-a',
  status: 'queued',
  text: TEXT,
  direction: 'out',
  replyToExternalId: null,
  channel: {
    id: 'ch-1',
    organizationId: 'org-a',
    kind: 'whatsapp_waha',
    status: 'connected',
    phoneE164: '+351910000099',
    config: {},
  },
  to: { kind: 'phone', value: '+351910000001' },
}

const CONTEXT = {
  status: 'queued',
  authorKind: 'user',
  channelId: 'ch-1',
  timezone: 'Europe/Lisbon',
  protection: {},
  lastInboundAt: '2026-12-14T11:00:00Z' as string | null,
  lastOutboundAt: null as string | null,
  recentTexts: [] as string[],
  queuedAt: '2026-12-14T11:59:50Z',
  teamWaitMinutes: 30,
  signatureName: null as string | null,
  hold: null as 'offline' | 'restricted' | 'health' | null,
  typingIndicator: true,
}

type Reserve = { allowed: boolean; waitSeconds: number; reason: string }
const OK: Reserve = { allowed: true, waitSeconds: 0, reason: 'ok' }

function setup(
  over: {
    status?: string
    context?: Partial<typeof CONTEXT> | null
    now?: Date
    reserves?: Reserve[]
    failAt?: number
    typing?: boolean
    restrictedCode?: string
    throttleMs?: number
    channelStatus?: OutboundRow['channel']['status']
  } = {},
) {
  const events: string[] = []
  let sent = 0
  const db = {
    getOutboundMessage: vi.fn(async () => ({
      ...ROW,
      status: over.status ?? 'queued',
      channel: { ...ROW.channel, status: over.channelStatus ?? ROW.channel.status },
    })),
    getChannelSecret: vi.fn(async () => null),
    markOutbound: vi.fn<ChannelDb['markOutbound']>(async () => {}),
  }
  const sendText = vi.fn(async (_runtime: unknown, _to: unknown, text: string) => {
    if (over.restrictedCode)
      throw Object.assign(new Error('x'), {
        code: 'number_restricted',
        detail: over.restrictedCode,
      })
    if (over.throttleMs)
      throw Object.assign(new Error('x'), { code: 'throttled', retryAfterMs: over.throttleMs })
    sent += 1
    if (sent === over.failAt) throw Object.assign(new Error('corpo'), { code: 'rate_limited' })
    events.push(`send:${text}`)
    return { externalId: `ext-${sent}` }
  })
  const setTyping = vi.fn(async (...args: unknown[]) => {
    events.push(args.includes(true) ? 'typing:on' : 'typing:off')
  })
  const adapter = {
    kind: 'whatsapp_waha',
    verify: () => true,
    parse: () => [],
    sendText,
    ...(over.typing === false ? {} : { setTyping }),
  } as unknown as ChannelAdapter
  const reserves = [...(over.reserves ?? [])]
  const reserve = vi.fn<(channelId: string, initiated: boolean) => Promise<Reserve>>(async () => {
    events.push('reserve')
    return reserves.shift() ?? OK
  })
  const queue = {
    claim: vi.fn(async () => []),
    complete: vi.fn(async () => {}),
    fail: vi.fn(async () => {}),
    extend: vi.fn(async () => true),
    beginEffect: vi.fn(async () => {
      events.push('effect')
      return true
    }),
    nextDelay: vi.fn(async () => null),
  }
  // O banco calcula a retenção a partir do estado do canal (app.channel_hold).
  const channelHeld = over.channelStatus && !['connected', 'disabled'].includes(over.channelStatus)
  const sendContext = vi.fn(async () =>
    over.context === null
      ? null
      : { ...CONTEXT, ...(channelHeld ? { hold: 'offline' as const } : {}), ...over.context },
  )
  const markRestriction = vi.fn(async () => {})
  let throttles = 0
  const noteThrottled = vi.fn(async () => (throttles += 1))
  const handler = createSendMessageHandler({
    markRestriction,
    noteThrottled,
    db: db as unknown as ChannelDb,
    queue,
    sendContext,
    reserve,
    getAdapter: () => adapter,
    decrypt: () => '',
    sleep: async (ms: number) => {
      events.push(`sleep:${ms}`)
    },
    now: () => over.now ?? NOON,
    random: () => 0,
  })
  return {
    db,
    sendText,
    reserve,
    queue,
    sendContext,
    events,
    handler,
    setTyping,
    markRestriction,
    noteThrottled,
    run: () => handler.run({ id: 1, organizationId: 'org-a', payload: { messageId: ID } }),
  }
}

const sleeps = (events: string[]) => events.filter((e) => e.startsWith('sleep:'))

describe('createSendMessageHandler', () => {
  it('é o job send_message e recusa organization_id no payload', () => {
    const { handler } = setup()
    expect(handler.kind).toBe('send_message')
    expect(handler.payload.safeParse({ messageId: ID }).success).toBe(true)
    expect(handler.payload.safeParse({ messageId: ID, organization_id: 'x' }).success).toBe(false)
  })

  it('envia em bolhas, com "a escrever", e marca uma vez com o id da última', async () => {
    const t = setup({ context: { authorKind: 'agent', recentTexts: [] } })
    await expect(t.run()).resolves.toEqual({ ok: true })
    expect(t.sendContext).toHaveBeenCalledWith('org-a', ID)
    expect(t.reserve).toHaveBeenCalledTimes(1)
    expect(t.reserve).toHaveBeenCalledWith('ch-1', false)
    expect(sleeps(t.events)).toEqual(['sleep:900', 'sleep:1200', 'sleep:1200'])
    const bubble = (text: string) => ['typing:on', 'sleep:1200', `send:${text}`, 'typing:off']
    expect(t.events.slice(t.events.indexOf('typing:on'))).toEqual([
      ...bubble('Primeiro parágrafo da resposta.'),
      ...bubble('Segundo parágrafo da resposta.'),
    ])
    // reserva a vaga, marca o começo do efeito e só então envia
    expect(t.events.indexOf('reserve')).toBeLessThan(t.events.indexOf('effect'))
    expect(t.events.indexOf('effect')).toBeLessThan(t.events.indexOf('typing:on'))
    expect(t.db.markOutbound).toHaveBeenCalledTimes(1)
    expect(t.db.markOutbound).toHaveBeenCalledWith({
      messageId: ID,
      status: 'sent',
      externalId: 'ext-2',
      errorCode: null,
    })
  })

  it('o ritmo vem da proteção do canal', async () => {
    const t = setup({
      context: { protection: { delayReadMs: 100, delayMinMs: 2000, delayMaxMs: 2000 } },
    })
    await t.run()
    expect(sleeps(t.events)).toEqual(['sleep:100', 'sleep:2000', 'sleep:2000'])
  })

  it('adaptador sem "a escrever": envia do mesmo jeito', async () => {
    const t = setup({ typing: false })
    await t.run()
    expect(t.sendText).toHaveBeenCalledTimes(2)
  })

  it('conversa iniciada pela clínica reserva como iniciada', async () => {
    const t = setup({ context: { lastInboundAt: null } })
    await t.run()
    expect(t.reserve).toHaveBeenCalledWith('ch-1', true)
  })

  it.each(['sent', 'delivered', 'read', 'failed', 'draft'])(
    'mensagem já "%s": não envia',
    async (status) => {
      const t = setup({ status, context: { status } })
      await expect(t.run()).resolves.toEqual({ ok: true })
      expect(t.sendText).not.toHaveBeenCalled()
      expect(t.db.markOutbound).not.toHaveBeenCalled()
    },
  )

  it('sem contexto (mensagem de outra clínica): not_found, sem enviar', async () => {
    const t = setup({ context: null })
    await expect(t.run()).resolves.toMatchObject({ ok: false, error: 'not_found' })
    expect(t.sendText).not.toHaveBeenCalled()
    expect(t.db.markOutbound).not.toHaveBeenCalled()
  })

  it.each(['agent', 'automation'])(
    '%s fora da janela: adia até abrir, sem gastar vaga',
    async (authorKind) => {
      const t = setup({ context: { authorKind }, now: DAWN })
      await expect(t.run()).resolves.toEqual({ ok: false, error: null, retryInSeconds: 3600 })
      expect(t.reserve).not.toHaveBeenCalled()
      expect(t.queue.beginEffect).not.toHaveBeenCalled()
      expect(t.sendText).not.toHaveBeenCalled()
      expect(t.db.markOutbound).not.toHaveBeenCalled()
    },
  )

  it.each(['agent', 'automation'])('%s com texto repetido: não envia', async (authorKind) => {
    const t = setup({ context: { authorKind, recentTexts: [TEXT, TEXT] } })
    await expect(t.run()).resolves.toEqual({ ok: true })
    expect(t.sendText).not.toHaveBeenCalled()
    expect(t.db.markOutbound).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: ID, status: 'failed', errorCode: 'repeated_content' }),
    )
  })

  it('a equipe não passa por janela nem repetição', async () => {
    const t = setup({ context: { recentTexts: [TEXT, TEXT] }, now: DAWN })
    await expect(t.run()).resolves.toEqual({ ok: true })
    expect(t.sendText).toHaveBeenCalledTimes(2)
  })

  it('espera curta pela vaga: dorme e reserva de novo', async () => {
    const t = setup({ reserves: [{ allowed: false, waitSeconds: 5, reason: 'gap' }] })
    await expect(t.run()).resolves.toEqual({ ok: true })
    expect(t.events.slice(0, 3)).toEqual(['reserve', 'sleep:5000', 'reserve'])
    expect(t.sendText).toHaveBeenCalledTimes(2)
  })

  it('espera média não segura a vaga do worker: volta para a fila', async () => {
    const t = setup({ reserves: [{ allowed: false, waitSeconds: 45, reason: 'gap' }] })
    await expect(t.run()).resolves.toEqual({ ok: false, error: null, retryInSeconds: 45 })
    expect(sleeps(t.events)).toEqual([])
    expect(t.sendText).not.toHaveBeenCalled()
  })

  it('espera longa (também para a equipe): adia sem enviar', async () => {
    const t = setup({ reserves: [{ allowed: false, waitSeconds: 3600, reason: 'day_cap' }] })
    await expect(t.run()).resolves.toEqual({ ok: false, error: null, retryInSeconds: 3600 })
    expect(t.queue.beginEffect).not.toHaveBeenCalled()
    expect(t.sendText).not.toHaveBeenCalled()
    expect(t.db.markOutbound).not.toHaveBeenCalled()
  })

  it('só marca o começo do envio depois da pausa de leitura', async () => {
    const t = setup()
    await t.run()
    expect(t.events.indexOf('sleep:900')).toBeLessThan(t.events.indexOf('effect'))
  })

  it('outra execução já começou a enviar este job: não envia', async () => {
    const t = setup()
    t.queue.beginEffect.mockResolvedValue(false)
    await expect(t.run()).resolves.toEqual({ ok: true })
    expect(t.sendText).not.toHaveBeenCalled()
    expect(t.db.markOutbound).not.toHaveBeenCalled()
  })

  it('a gravação de "enviada" falha uma vez: tenta de novo, sem reenviar', async () => {
    const t = setup()
    t.db.markOutbound.mockRejectedValueOnce(new Error('rede'))
    await expect(t.run()).resolves.toEqual({ ok: true })
    expect(t.db.markOutbound).toHaveBeenCalledTimes(2)
    expect(t.sendText).toHaveBeenCalledTimes(2)
  })

  it('falha na primeira bolha: failed com o código do provedor', async () => {
    const t = setup({ failAt: 1 })
    await t.run()
    expect(t.sendText).toHaveBeenCalledTimes(1)
    expect(t.db.markOutbound).toHaveBeenCalledTimes(1)
    expect(t.db.markOutbound).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed', errorCode: 'rate_limited' }),
    )
  })

  it('falha depois da primeira bolha: partial_send, sem marcar enviada', async () => {
    const t = setup({ failAt: 2 })
    await t.run()
    expect(t.db.markOutbound).toHaveBeenCalledTimes(1)
    expect(t.db.markOutbound).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed', errorCode: 'partial_send' }),
    )
  })
})

describe('canal fora do ar (mensagem da equipe)', () => {
  it.each(['disconnected', 'error', 'pending', 'connecting'] as const)(
    'canal %s dentro do prazo: fica na fila e volta em 30 s',
    async (channelStatus) => {
      const t = setup({ channelStatus })
      await expect(t.run()).resolves.toEqual({ ok: false, error: null, retryInSeconds: 30 })
      expect(t.reserve).not.toHaveBeenCalled()
      expect(t.queue.beginEffect).not.toHaveBeenCalled()
      expect(t.sendText).not.toHaveBeenCalled()
      expect(t.db.markOutbound).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['passado o prazo', { queuedAt: '2026-12-14T11:30:00Z' }],
    ['espera 0: na hora', { teamWaitMinutes: 0 }],
  ])('%s: não enviada, channel_offline', async (_label, context) => {
    const t = setup({ channelStatus: 'disconnected', context })
    await expect(t.run()).resolves.toEqual({ ok: true })
    expect(t.sendText).not.toHaveBeenCalled()
    expect(t.db.markOutbound).toHaveBeenCalledWith({
      messageId: ID,
      status: 'failed',
      externalId: null,
      errorCode: 'channel_offline',
    })
  })

  it('a IA também espera, sem prazo: o envio nunca se perde (2.2r)', async () => {
    const t = setup({ channelStatus: 'disconnected', context: { authorKind: 'agent' } })
    await expect(t.run()).resolves.toEqual({ ok: false, error: null, retryInSeconds: 30 })
    expect(t.sendText).not.toHaveBeenCalled()
  })

  it('canal desligado pelo dono continua falhando na hora, sem esperar', async () => {
    const t = setup({ channelStatus: 'disabled' })
    await t.run()
    expect(t.sendText).not.toHaveBeenCalled()
    expect(t.db.markOutbound).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed', errorCode: 'channel_disabled' }),
    )
  })
})

describe('assinatura do atendente', () => {
  const signed = { context: { signatureName: 'rita' } }
  const sends = (events: string[]) => events.filter((e) => e.startsWith('send:'))

  it('só a primeira bolha leva o nome, e o que se grava não tem o texto', async () => {
    const t = setup(signed)
    await t.run()
    expect(sends(t.events)).toEqual([
      'send:*Rita*\nPrimeiro parágrafo da resposta.',
      'send:Segundo parágrafo da resposta.',
    ])
    expect(t.db.markOutbound).toHaveBeenCalledWith({
      messageId: ID,
      status: 'sent',
      externalId: 'ext-2',
      errorCode: null,
    })
  })

  it('cada tentativa monta de novo a partir do original: não assina duas vezes', async () => {
    const t = setup(signed)
    await t.run()
    await t.run()
    expect(sends(t.events)).toHaveLength(4)
    expect(sends(t.events)[2]).toBe('send:*Rita*\nPrimeiro parágrafo da resposta.')
  })

  it('falha do provedor não grava a assinatura em lado nenhum', async () => {
    const t = setup({ ...signed, failAt: 1 })
    await t.run()
    expect(JSON.stringify(t.db.markOutbound.mock.calls)).not.toContain('Rita')
  })

  it.each(['agent', 'automation'])('%s não assina por aqui', async (authorKind) => {
    const t = setup({ context: { authorKind, signatureName: 'Rita' } })
    await t.run()
    expect(sends(t.events)[0]).toBe('send:Primeiro parágrafo da resposta.')
  })
})

describe('retenção do número (2.2r)', () => {
  const run = async (t: ReturnType<typeof setup>) => t.run()

  it.each(['offline', 'restricted', 'health'] as const)(
    'IA com o número %s: espera, sem falhar, sem reservar',
    async (hold) => {
      const t = setup({ context: { authorKind: 'agent', hold } })
      expect(await run(t)).toEqual({ ok: false, error: null, retryInSeconds: 30 })
      expect(t.db.markOutbound).not.toHaveBeenCalled()
      expect(t.reserve).not.toHaveBeenCalled()
    },
  )

  it('equipe com o número restrito além do prazo: não enviada, repetível', async () => {
    const t = setup({ context: { hold: 'restricted', queuedAt: '2026-12-14T11:00:00Z' } })
    expect(await run(t)).toEqual({ ok: true })
    expect(t.db.markOutbound).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed', errorCode: 'channel_offline' }),
    )
  })

  it('equipe com a saúde retida: espera sem prazo', async () => {
    const t = setup({ context: { hold: 'health', queuedAt: '2026-12-14T08:00:00Z' } })
    expect(await run(t)).toEqual({ ok: false, error: null, retryInSeconds: 30 })
  })

  it('o WhatsApp restringe no envio: marca o canal com o código', async () => {
    const t = setup({ context: { authorKind: 'agent' }, restrictedCode: '475' })
    await run(t)
    expect(t.markRestriction).toHaveBeenCalledWith('ch-1', '475')
    expect(t.db.markOutbound).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed', errorCode: 'number_restricted' }),
    )
  })

  it('"vá devagar": a mesma linha fica na fila e volta depois do tempo pedido', async () => {
    const t = setup({ context: { authorKind: 'agent' }, throttleMs: 90_000 })
    expect(await run(t)).toEqual({ ok: false, error: null, retryInSeconds: 90 })
    expect(t.db.markOutbound).not.toHaveBeenCalled()
  })

  it('"vá devagar" para sempre: falha depois do teto', async () => {
    const t = setup({ context: { authorKind: 'agent' }, throttleMs: 1 })
    for (let i = 0; i < 4; i += 1) {
      expect(await run(t)).toEqual({ ok: false, error: null, retryInSeconds: 30 })
    }
    expect(await run(t)).toEqual({ ok: true })
    expect(t.db.markOutbound).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed', errorCode: 'channel_throttled' }),
    )
  })

  it.each([
    ['user', true],
    ['agent', false],
  ] as const)('%s (indicador %s): sem "a escrever"', async (authorKind, typingIndicator) => {
    const t = setup({ context: { authorKind, typingIndicator } })
    await run(t)
    expect(t.setTyping).not.toHaveBeenCalled()
  })
})

describe('estilo da versão do agente (2.11a)', () => {
  const sentTexts = (t: ReturnType<typeof setup>) =>
    t.events.filter((e) => e.startsWith('send:')).map((e) => e.slice(5))
  const style = (
    over: Partial<{ splitMessages: boolean; maxMessages: number; maxChars: number }>,
  ) => ({
    authorKind: 'agent',
    agentStyle: { splitMessages: true, maxMessages: 3, maxChars: 500, ...over },
  })

  it('divisão ligada: uma bolha por parágrafo, no teto da versão', async () => {
    const t = setup({ context: style({}) })
    await t.run()
    expect(sentTexts(t)).toEqual([
      'Primeiro parágrafo da resposta.',
      'Segundo parágrafo da resposta.',
    ])
  })

  it('divisão desligada: uma bolha só, com os parágrafos', async () => {
    const t = setup({ context: style({ splitMessages: false }) })
    await t.run()
    expect(sentTexts(t)).toEqual([TEXT])
  })

  it('teto de bolhas da versão: o resto segue junto na última', async () => {
    const t = setup({ context: style({ maxMessages: 1 }) })
    await t.run()
    expect(sentTexts(t)).toEqual([TEXT])
  })
})
