import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createWahaAdapter } from '@/lib/channels/adapters/waha'
import { registerAdapter } from '@/lib/channels/registry'
import { inboundEventSchema, type ChannelRuntime } from '@/lib/channels/types'

const SECRET = 'segredo-hmac-de-teste'
const sign = (body: string, secret = SECRET) =>
  createHmac('sha512', secret).update(Buffer.from(body, 'utf8')).digest('hex')
const req = (rawBody: string, signature?: string) => ({
  rawBody,
  headers: new Headers(signature === undefined ? {} : { 'x-webhook-hmac': signature }),
})

type Json = Record<string, unknown> & { payload: Record<string, unknown> }
const fixture = (name: string): Json =>
  JSON.parse(readFileSync(join(__dirname, '../fixtures/waha', `${name}.json`), 'utf8'))
const adapter = createWahaAdapter()
const parse = (body: unknown) => adapter.parse(req(JSON.stringify(body)))
const withPayload = (name: string, payload: Record<string, unknown>): Json => {
  const f = fixture(name)
  return { ...f, payload: { ...f.payload, ...payload } }
}

describe('assinatura do WAHA', () => {
  const body = '{"event":"message.any","texto":"ação 😀"}'

  it('HMAC-SHA512 hex do corpo em UTF-8 passa', () => {
    expect(adapter.verify(req(body, sign(body)), SECRET)).toBe(true)
  })

  it.each([
    ['chave errada', sign(body, 'outra')],
    ['de outro corpo', sign(`${body} `)],
    ['curta', 'abc'],
    ['vazia', ''],
  ])('cabeçalho presente e %s: recusa, mesmo sem exigir assinatura', (_, signature) => {
    expect(adapter.verify(req(body, signature), SECRET)).toBe(false)
  })

  it('cabeçalho presente e canal sem segredo: recusa', () => {
    expect(adapter.verify(req(body, sign(body)), null)).toBe(false)
  })

  it('sem cabeçalho: passa só quando o servidor não assina', () => {
    expect(adapter.verify(req(body), SECRET)).toBe(true)
    expect(createWahaAdapter({ requireSignature: true }).verify(req(body), SECRET)).toBe(false)
  })
})

describe('leitura do que o WAHA manda', () => {
  it('é o adaptador do WhatsApp por QR', () => {
    expect(adapter.kind).toBe('whatsapp_waha')
  })

  it('mensagem de texto: telefone, nome, id canônico e hora', () => {
    const events = parse(fixture('message-text'))
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      type: 'message',
      externalId: '3EB0TEXT',
      address: { kind: 'phone', value: '+351910000002' },
      displayName: 'Paciente Teste',
      text: 'Olá, quero marcar',
      mediaKind: 'none',
    })
    expect(inboundEventSchema.parse(events[0])).toMatchObject({
      sentAt: new Date(1797069600 * 1000),
    })
    expect((events[0] as { unknownFormat?: boolean }).unknownFormat).not.toBe(true)
  })

  it('corpo com BOM na frente também é lido', () => {
    const raw = `﻿${JSON.stringify(fixture('message-text'))}`
    expect(adapter.parse(req(raw))).toHaveLength(1)
  })

  it('o evento "message" vale como o "message.any"', () => {
    expect(parse({ ...fixture('message-text'), event: 'message' })[0]).toMatchObject({
      type: 'message',
      externalId: '3EB0TEXT',
    })
  })

  it('fromMe no NOWEB não traz "to": o contato sai do id da mensagem, nunca do próprio número', () => {
    expect(parse(withPayload('message-from-me', { to: undefined }))[0]).toMatchObject({
      type: 'message_from_owner',
      address: { kind: 'phone', value: '+351910000002' },
    })
  })

  it('mensagem da própria clínica: o contato é o destinatário', () => {
    expect(parse(fixture('message-from-me'))[0]).toMatchObject({
      type: 'message_from_owner',
      externalId: '3EB0MINE',
      address: { kind: 'phone', value: '+351910000002' },
      text: 'Bom dia',
    })
  })

  it.each([
    ['120363000000000000@g.us', 'group'],
    ['status@broadcast', 'broadcast'],
    ['351910000009@broadcast', 'broadcast'],
    ['120363000000000000@newsletter', 'newsletter'],
  ])('%s é ignorado (%s)', (from, errorCode) => {
    const events = parse(withPayload('message-group', { from }))
    expect(events[0]).toMatchObject({ type: 'ignored', errorCode })
    expect(inboundEventSchema.safeParse(events[0]).success).toBe(true)
  })

  it('@lid usa o telefone real de remoteJidAlt', () => {
    expect(parse(fixture('message-lid'))[0]).toMatchObject({
      type: 'message',
      externalId: '3EB0LID',
      address: { kind: 'phone', value: '+351910000003' },
    })
  })

  it('@lid sem o telefone real: ignorado, nunca vira telefone', () => {
    const events = parse(withPayload('message-lid', { _data: { key: {} } }))
    expect(events[0]).toMatchObject({ type: 'ignored', errorCode: 'lid_unresolved' })
    expect(JSON.stringify(events)).not.toContain('+111111111111111')
  })

  it.each([
    ['image/jpeg', 'image'],
    ['audio/ogg; codecs=opus', 'audio'],
    ['video/mp4', 'video'],
    ['application/pdf', 'document'],
  ])('mídia %s entra como %s', (mimetype, mediaKind) => {
    const body = withPayload('message-text', { body: '', hasMedia: true, media: { mimetype } })
    expect(parse(body)[0]).toMatchObject({ type: 'message', mediaKind })
  })

  it('mídia leva a URL, o tipo e o nome (limpo) do arquivo; texto não leva nada', () => {
    const body = withPayload('message-text', {
      body: 'legenda',
      hasMedia: true,
      media: {
        url: 'http://localhost:3000/api/files/s/a.pdf',
        mimetype: 'application/pdf',
        filename: ' a\u202E.pdf ',
      },
    })
    expect(parse(body)[0]).toMatchObject({
      mediaUrl: 'http://localhost:3000/api/files/s/a.pdf',
      mediaMime: 'application/pdf',
      mediaFilename: 'a.pdf',
    })
    const texto = parse(withPayload('message-text', {}))[0] as Record<string, unknown>
    expect(texto.mediaUrl ?? null).toBeNull()
  })

  it.each([
    [{ location: { latitude: '38.7', longitude: '-9.1' } }, 'location'],
    [{ vCards: ['BEGIN:VCARD\nEND:VCARD'] }, 'contact'],
    [{ hasMedia: true }, 'other'],
  ])('sem texto, %j entra como %s', (extra, mediaKind) => {
    const events = parse(withPayload('message-text', { body: '', ...extra }))
    expect(events[0]).toMatchObject({ type: 'message', mediaKind })
    expect((events[0] as { unknownFormat?: boolean }).unknownFormat).not.toBe(true)
  })

  it('sem texto, sem mídia e sem tipo conhecido: formato desconhecido', () => {
    expect(parse(withPayload('message-text', { body: '' }))[0]).toMatchObject({
      type: 'message',
      unknownFormat: true,
    })
  })

  it.each([
    ['SERVER', 'sent'],
    ['DEVICE', 'delivered'],
    ['READ', 'read'],
    ['PLAYED', 'read'],
    ['ERROR', 'failed'],
  ])('ack %s vira %s, com o id canônico', (ackName, status) => {
    expect(parse(withPayload('ack', { ackName }))[0]).toMatchObject({
      type: 'status',
      externalId: '3EB0ACK',
      status,
    })
  })

  it.each(['PENDING', 'UNKNOWN'])('ack %s é ignorado', (ackName) => {
    const events = parse(withPayload('ack', { ackName }))
    expect(events[0]).toMatchObject({ type: 'ignored', externalId: '3EB0ACK' })
    expect(inboundEventSchema.safeParse(events[0]).success).toBe(true)
  })

  it.each([
    ['STOPPED', 'disconnected'],
    ['STARTING', 'connecting'],
    ['SCAN_QR_CODE', 'connecting'],
    ['PASSKEY_REQUIRED', 'connecting'],
    ['WORKING', 'connected'],
    ['FAILED', 'error'],
  ])('sessão %s vira %s', (waha, status) => {
    expect(parse(withPayload('session-status', { status: waha }))[0]).toMatchObject({
      type: 'session',
      status,
      phoneE164: '+351910000001',
    })
  })

  it('evento desconhecido não gera nada', () => {
    expect(parse({ ...fixture('session-status'), event: 'presence.update' })).toEqual([])
  })
})

describe('envio pelo adaptador', () => {
  const runtime: ChannelRuntime = {
    id: 'ch-1',
    organizationId: 'org-a',
    kind: 'whatsapp_waha',
    phoneE164: null,
    config: {},
    secret: null,
  }
  function setup(check: unknown = { numberExists: false }, sendStatus = 201) {
    const loadRuntime = vi.fn(async () => ({
      baseUrl: 'http://waha:3000',
      apiKey: 'chave-do-servidor',
      session: 'c1_2',
    }))
    const fetchImpl = vi.fn<typeof fetch>(async (input) =>
      String(input).includes('check-exists')
        ? Response.json(check)
        : Response.json({ id: 'true_x@c.us_3EB0OUT' }, { status: sendStatus }),
    )
    const send = (phone: string, replyToExternalId?: string) =>
      createWahaAdapter({ loadRuntime, fetchImpl }).sendText(
        runtime,
        { kind: 'phone', value: phone },
        'olá',
        { replyToExternalId },
      )
    const calls = () => fetchImpl.mock.calls.map(([url]) => String(url))
    const sent = () =>
      JSON.parse(String(fetchImpl.mock.calls.at(-1)![1]!.body)) as Record<string, unknown>
    return { loadRuntime, send, calls, sent }
  }

  it('número com uma só grafia: envia direto e devolve o id canônico', async () => {
    const t = setup()
    expect(await t.send('+351910000002', '3EB0ORIG')).toEqual({ externalId: '3EB0OUT' })
    expect(t.loadRuntime).toHaveBeenCalledWith('ch-1')
    expect(t.calls()).toEqual(['http://waha:3000/api/sendText'])
    expect(t.sent()).toEqual({
      session: 'c1_2',
      chatId: '351910000002@c.us',
      text: 'olá',
      reply_to: '3EB0ORIG',
    })
  })

  it('celular BR: pergunta ao WhatsApp a grafia certa', async () => {
    const t = setup({ numberExists: true, chatId: '551190000001@c.us' })
    await t.send('+5511990000001')
    expect(t.calls()[0]).toContain('/api/contacts/check-exists?')
    expect(t.sent().chatId).toBe('551190000001@c.us')
  })

  it('celular BR sem resposta útil: cai na grafia canônica', async () => {
    const t = setup({ numberExists: false })
    await t.send('+5511990000001')
    expect(t.sent().chatId).toBe('5511990000001@c.us')
  })

  it('erro do WAHA vira exceção com código curto', async () => {
    const t = setup(undefined, 500)
    await expect(t.send('+351910000002')).rejects.toMatchObject({ code: 'send_unconfirmed' })
  })
})

// Rotas: o WAHA entra só pela rota dele.
const routes = vi.hoisted(() => ({
  channelDb: {
    findChannelByTokenHash: vi.fn(async () => ({
      id: 'ch-1',
      organizationId: 'org-a',
      kind: 'whatsapp_waha',
      status: 'connected',
      phoneE164: null,
      config: {},
    })),
    getChannelSecret: vi.fn(async () => null),
    setChannelSession: vi.fn(async () => {}),
    recordEvent: vi.fn(async () => {}),
  },
  webhookContext: vi.fn(),
  noteWahaWebhook: vi.fn(async () => {}),
}))
vi.mock('@/lib/supabase/channels-admin', () => ({
  createAdminChannelDb: () => routes.channelDb,
}))
vi.mock('@/lib/supabase/waha-admin', () => ({
  webhookContext: routes.webhookContext,
  noteWahaWebhook: routes.noteWahaWebhook,
  loadWahaRuntime: vi.fn(),
}))

describe('rotas de webhook', () => {
  const body = JSON.stringify(fixture('session-status'))
  const post = async (path: 'waha' | 'channels') => {
    const route =
      path === 'waha'
        ? await import('@/app/api/webhooks/waha/[token]/route')
        : await import('@/app/api/webhooks/channels/[token]/route')
    return route.POST(new Request('http://x', { method: 'POST', body }), {
      params: Promise.resolve({ token: 'tok' }),
    })
  }
  // O contrato não fixa a grafia dos campos devolvidos por webhookContext: valem as duas.
  const context = (signs: boolean) =>
    routes.webhookContext.mockResolvedValue({
      channelId: 'ch-1',
      channel_id: 'ch-1',
      signsWebhooks: signs,
      signs_webhooks: signs,
    })

  beforeEach(() => vi.clearAllMocks())

  it('token sem canal WAHA: 404 e nada é anotado', async () => {
    routes.webhookContext.mockResolvedValue(null)
    expect((await post('waha')).status).toBe(404)
    expect(routes.channelDb.setChannelSession).not.toHaveBeenCalled()
    expect(routes.noteWahaWebhook).not.toHaveBeenCalled()
  })

  it('servidor que não assina: processa sem cabeçalho e anota como sem assinatura', async () => {
    context(false)
    expect((await post('waha')).status).toBe(200)
    expect(routes.channelDb.setChannelSession).toHaveBeenCalledWith(
      'ch-1',
      'connected',
      '+351910000001',
    )
    expect(routes.noteWahaWebhook).toHaveBeenCalledWith('ch-1', false)
  })

  it('servidor que assina: sem cabeçalho dá 401 e nada muda', async () => {
    context(true)
    expect((await post('waha')).status).toBe(401)
    expect(routes.channelDb.setChannelSession).not.toHaveBeenCalled()
    expect(routes.noteWahaWebhook).not.toHaveBeenCalled()
  })

  it('falha ao anotar não derruba a resposta', async () => {
    context(false)
    routes.noteWahaWebhook.mockRejectedValueOnce(new Error('banco fora'))
    expect((await post('waha')).status).toBe(200)
  })

  it('a rota genérica não atende canal WAHA', async () => {
    // Mesmo com o adaptador no registro, a rota genérica não o usa.
    registerAdapter(createWahaAdapter())
    expect((await post('channels')).status).toBe(200)
    expect(routes.channelDb.setChannelSession).not.toHaveBeenCalled()
    expect(routes.channelDb.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'ignored', errorCode: 'no_adapter' }),
    )
  })
})

describe('número BR: o WhatsApp é perguntado uma vez', () => {
  it('"digitando" ligado e desligado não repete o check-exists', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      Response.json(
        String(url).includes('check-exists')
          ? { numberExists: true, chatId: '553188887777@c.us' }
          : {},
      ),
    )
    const adapter = createWahaAdapter({
      fetchImpl,
      loadRuntime: async () => ({ baseUrl: 'http://waha', apiKey: 'k', session: 's' }),
    })
    const runtime = { id: 'ch' } as ChannelRuntime
    const to = { kind: 'phone', value: '+5531988887777' } as const
    await adapter.setTyping!(runtime, to, true)
    await adapter.setTyping!(runtime, to, false)
    const asked = fetchImpl.mock.calls.filter(([url]) => String(url).includes('check-exists'))
    expect(asked).toHaveLength(1)
  })
})
