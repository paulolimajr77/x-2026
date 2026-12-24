import { describe, expect, it, vi } from 'vitest'
import { ChannelDbError, type ChannelDb, type ChannelRow } from '@/lib/channels/db'
import { classifyEvent, handleWebhook } from '@/lib/channels/ingest'
import { hashWebhookToken } from '@/lib/channels/token'
import type { ChannelAdapter, InboundEvent } from '@/lib/channels/types'

const CH: ChannelRow = {
  id: 'ch-1',
  organizationId: 'org-a',
  kind: 'whatsapp_waha',
  status: 'connected',
  phoneE164: null,
  config: {},
}
const SENT = new Date('2026-12-12T10:00:00.000Z')

function msg(over: Record<string, unknown> = {}): InboundEvent {
  return {
    type: 'message',
    externalId: 'E1',
    address: { kind: 'phone', value: '+351910000001' },
    text: 'oi',
    mediaKind: 'none',
    sentAt: SENT,
    fromMe: false,
    ...over,
  } as InboundEvent
}

function setup(
  o: {
    channel?: ChannelRow | null
    events?: InboundEvent[]
    verify?: boolean
    cipher?: string | null
    adapter?: ChannelAdapter | undefined | 'none'
  } = {},
) {
  const db = {
    findChannelByTokenHash: vi.fn(async () => ('channel' in o ? o.channel! : CH)),
    getChannelSecret: vi.fn(async () => ('cipher' in o ? o.cipher! : 'cipher')),
    ingestInbound: vi.fn<ChannelDb['ingestInbound']>(async () => ({
      messageId: 'm-1',
      conversationId: 'cv-1',
      contactId: 'ct-1',
      duplicate: false,
    })),
    markOutboundByExternal: vi.fn(async () => {}),
    setChannelSession: vi.fn(async () => {}),
    recordEvent: vi.fn<ChannelDb['recordEvent']>(async () => {}),
    getOutboundMessage: vi.fn(async () => null),
    markOutbound: vi.fn(async () => {}),
  }
  const adapter: ChannelAdapter = {
    kind: 'whatsapp_waha',
    verify: vi.fn(() => o.verify ?? true),
    parse: vi.fn(() => o.events ?? [msg()]),
    sendText: vi.fn(async () => ({ externalId: 'x' })),
  }
  const decrypt = vi.fn(() => 'plain-secret')
  const onWarn = vi.fn()
  const afterIngest = {
    dispatch: vi.fn(async () => {}),
    opt_out: vi.fn(async () => {}),
  }
  const getAdapter = vi.fn(() => (o.adapter === 'none' ? undefined : (o.adapter ?? adapter)))
  const call = (token = 'tok-123', body = '{}') =>
    handleWebhook(token, new Headers({ 'x-sig': 'abc' }), body, {
      db: db as unknown as ChannelDb,
      getAdapter,
      decrypt,
      now: () => SENT,
      afterIngest,
      onWarn,
    })
  return { db, adapter, decrypt, onWarn, afterIngest, getAdapter, call }
}

const events = (t: ReturnType<typeof setup>) =>
  t.db.recordEvent.mock.calls.map((c) => c[0] as unknown as Record<string, unknown>)

describe('handleWebhook: limites e token', () => {
  it('corpo acima de 1 MiB: 413 sem tocar no banco', async () => {
    const t = setup()
    const out = await t.call('tok', 'x'.repeat(1_048_577))
    expect(out.status).toBe(413)
    expect(t.db.findChannelByTokenHash).not.toHaveBeenCalled()
  })

  it('exatamente 1 MiB ainda é aceito', async () => {
    const t = setup()
    const out = await t.call('tok', 'x'.repeat(1_048_576))
    expect(out.status).toBe(200)
  })

  it('token vazio ou com mais de 100 caracteres: 404 sem tocar no banco', async () => {
    const t = setup()
    expect((await t.call('')).status).toBe(404)
    expect((await t.call('t'.repeat(101))).status).toBe(404)
    expect(t.db.findChannelByTokenHash).not.toHaveBeenCalled()
  })

  it('procura o canal pelo hash do token', async () => {
    const t = setup()
    await t.call('tok-123')
    expect(t.db.findChannelByTokenHash).toHaveBeenCalledWith(hashWebhookToken('tok-123'))
  })

  it('token desconhecido: 404 e nenhuma outra chamada ao banco (sem evento, sem segredo)', async () => {
    const t = setup({ channel: null })
    const out = await t.call()
    expect(out).toEqual({ status: 404 })
    expect(t.db.getChannelSecret).not.toHaveBeenCalled()
    expect(t.db.recordEvent).not.toHaveBeenCalled()
    expect(t.db.ingestInbound).not.toHaveBeenCalled()
    expect(t.adapter.parse).not.toHaveBeenCalled()
    expect(t.db.findChannelByTokenHash).toHaveBeenCalledTimes(1)
  })
})

describe('handleWebhook: canal, segredo e assinatura', () => {
  it('canal desabilitado: evento ignored (channel_disabled) e 200; não lê segredo nem ingere', async () => {
    const t = setup({ channel: { ...CH, status: 'disabled' } })
    const out = await t.call()
    expect(out.status).toBe(200)
    expect(events(t)).toEqual([
      expect.objectContaining({
        channelId: 'ch-1',
        outcome: 'ignored',
        errorCode: 'channel_disabled',
      }),
    ])
    expect(t.db.getChannelSecret).not.toHaveBeenCalled()
    expect(t.db.ingestInbound).not.toHaveBeenCalled()
  })

  it('sem adaptador para o tipo: ignored (no_adapter) e 200', async () => {
    const t = setup({ adapter: 'none' })
    const out = await t.call()
    expect(out.status).toBe(200)
    expect(events(t)).toEqual([
      expect.objectContaining({ outcome: 'ignored', errorCode: 'no_adapter' }),
    ])
    expect(t.db.getChannelSecret).not.toHaveBeenCalled()
    expect(t.db.ingestInbound).not.toHaveBeenCalled()
  })

  it('o segredo é decifrado com o contexto channel:<org>:<canal> e vai ao verify', async () => {
    const t = setup()
    await t.call()
    expect(t.db.getChannelSecret).toHaveBeenCalledWith('ch-1')
    expect(t.decrypt).toHaveBeenCalledWith('cipher', 'channel:org-a:ch-1')
    expect(t.adapter.verify).toHaveBeenCalledWith(
      expect.objectContaining({ rawBody: '{}', headers: expect.any(Headers) }),
      'plain-secret',
    )
  })

  it('canal sem segredo: verify recebe nulo e nada é decifrado', async () => {
    const t = setup({ cipher: null })
    await t.call()
    expect(t.decrypt).not.toHaveBeenCalled()
    expect(t.adapter.verify).toHaveBeenCalledWith(expect.anything(), null)
  })

  it('assinatura inválida: 401 sem corpo, evento bad_signature e nenhuma ingestão', async () => {
    const t = setup({ verify: false })
    const out = await t.call()
    expect(out).toEqual({ status: 401 })
    expect(events(t)).toEqual([expect.objectContaining({ outcome: 'bad_signature' })])
    expect(t.adapter.parse).not.toHaveBeenCalled()
    expect(t.db.ingestInbound).not.toHaveBeenCalled()
  })

  it('segredo ilegível (decrypt lança): 401 e evento failed secret_unreadable', async () => {
    const t = setup()
    t.decrypt.mockImplementation(() => {
      throw new Error('chave errada sk-777')
    })
    const out = await t.call()
    expect(out).toEqual({ status: 401 })
    expect(events(t)).toEqual([
      expect.objectContaining({ outcome: 'failed', errorCode: 'secret_unreadable' }),
    ])
    expect(JSON.stringify(events(t))).not.toContain('sk-777')
    expect(t.db.ingestInbound).not.toHaveBeenCalled()
  })
})

describe('handleWebhook: eventos', () => {
  it('lista vazia, parse que lança e evento inválido: ignored e 200', async () => {
    const vazio = setup({ events: [] })
    expect((await vazio.call()).status).toBe(200)
    expect(events(vazio)).toEqual([
      expect.objectContaining({ outcome: 'ignored', eventType: 'unparseable' }),
    ])

    const lanca = setup()
    ;(lanca.adapter.parse as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('json ruim')
    })
    expect((await lanca.call()).status).toBe(200)
    expect(events(lanca)).toEqual([expect.objectContaining({ outcome: 'ignored' })])

    const estranho = setup({ events: [{ type: 'coisa_estranha' } as unknown as InboundEvent] })
    expect((await estranho.call()).status).toBe(200)
    expect(events(estranho)).toEqual([expect.objectContaining({ outcome: 'ignored' })])
    for (const t of [vazio, lanca, estranho]) expect(t.db.ingestInbound).not.toHaveBeenCalled()
  })

  it('mensagem com texto vazio e id vazio é inválida: ignored, sem ingestão', async () => {
    const t = setup({ events: [msg({ externalId: '' })] })
    expect((await t.call()).status).toBe(200)
    expect(t.db.ingestInbound).not.toHaveBeenCalled()
    expect(events(t)).toEqual([expect.objectContaining({ outcome: 'ignored' })])
  })

  it('mídia: a URL, o tipo e o nome seguem para a ingestão (que pede a guarda); texto não leva nada', async () => {
    const t = setup({
      events: [
        msg({
          mediaKind: 'image',
          mediaUrl: 'http://waha:3000/api/files/s/a.jpg',
          mediaMime: 'image/jpeg',
          mediaFilename: 'a.jpg',
        } as Partial<InboundEvent>),
      ],
    })
    await t.call()
    expect(t.db.ingestInbound).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaUrl: 'http://waha:3000/api/files/s/a.jpg',
        mediaMime: 'image/jpeg',
        mediaFilename: 'a.jpg',
      }),
    )
    const texto = setup()
    await texto.call()
    expect(texto.db.ingestInbound).toHaveBeenCalledWith(expect.objectContaining({ mediaUrl: null }))
  })

  it('mensagem do paciente: ingere com o canal, registra accepted e roda o pós-ingestão', async () => {
    const t = setup()
    const out = await t.call()
    expect(out).toEqual({ status: 200 })
    expect(t.db.ingestInbound).toHaveBeenCalledTimes(1)
    expect(t.db.ingestInbound).toHaveBeenCalledWith(
      expect.objectContaining({
        channelId: 'ch-1',
        addressKind: 'phone',
        address: '+351910000001',
        externalId: 'E1',
        text: 'oi',
        mediaKind: 'none',
        sentAt: SENT,
        optOutMarketing: false,
      }),
    )
    expect(events(t)).toEqual([
      expect.objectContaining({ outcome: 'accepted', externalId: 'E1', eventType: 'message' }),
    ])
    expect(t.afterIngest.dispatch).toHaveBeenCalledWith({
      channelId: 'ch-1',
      organizationId: 'org-a',
      conversationId: 'cv-1',
      contactId: 'ct-1',
      messageId: 'm-1',
    })
  })

  it('dois eventos no mesmo corpo: duas ingestões', async () => {
    const t = setup({
      events: [msg({ externalId: 'E1' }), msg({ externalId: 'E2', text: 'outra' })],
    })
    expect((await t.call()).status).toBe(200)
    expect(t.db.ingestInbound).toHaveBeenCalledTimes(2)
    expect(events(t)).toHaveLength(2)
    expect(t.afterIngest.dispatch).toHaveBeenCalledTimes(2)
  })

  it('endereço inválido: ignored invalid_address, sem ingerir', async () => {
    const t = setup({ events: [msg({ address: { kind: 'phone', value: 'abc' } })] })
    expect((await t.call()).status).toBe(200)
    expect(t.db.ingestInbound).not.toHaveBeenCalled()
    expect(events(t)).toEqual([
      expect.objectContaining({ outcome: 'ignored', errorCode: 'invalid_address' }),
    ])
  })

  it('pedido de saída vira optOutMarketing', async () => {
    const t = setup({ events: [msg({ text: 'SAIR!' })] })
    await t.call()
    expect(t.db.ingestInbound).toHaveBeenCalledWith(
      expect.objectContaining({ optOutMarketing: true }),
    )
  })

  it('duplicado: evento duplicate e o pós-ingestão não roda', async () => {
    const t = setup()
    t.db.ingestInbound.mockResolvedValue({
      messageId: 'm-1',
      conversationId: 'cv-1',
      contactId: 'ct-1',
      duplicate: true,
    })
    expect((await t.call()).status).toBe(200)
    expect(events(t)).toEqual([expect.objectContaining({ outcome: 'duplicate', externalId: 'E1' })])
    expect(t.afterIngest.dispatch).not.toHaveBeenCalled()
    expect(t.afterIngest.opt_out).not.toHaveBeenCalled()
  })

  it('canal indisponível no banco (messageId nulo): ignored channel_unavailable, sem pós-ingestão', async () => {
    const t = setup()
    t.db.ingestInbound.mockResolvedValue({
      messageId: null,
      conversationId: null,
      contactId: null,
      duplicate: false,
    })
    expect((await t.call()).status).toBe(200)
    expect(events(t)).toEqual([
      expect.objectContaining({ outcome: 'ignored', errorCode: 'channel_unavailable' }),
    ])
    expect(t.afterIngest.dispatch).not.toHaveBeenCalled()
  })

  it('texto que diz "organization_id = <outra clínica>" não vira campo: só channelId vai ao banco', async () => {
    const OUTRA = 'b5000000-0000-4000-8000-00000000000b'
    const t = setup({ events: [msg({ text: `oi, organization_id = ${OUTRA}` })] })
    await t.call()
    const arg = t.db.ingestInbound.mock.calls[0]![0] as unknown as Record<string, unknown>
    const permitidos = [
      'channelId',
      'addressKind',
      'address',
      'displayName',
      'externalId',
      'text',
      'mediaKind',
      'mediaMeta',
      'mediaUrl',
      'mediaMime',
      'mediaFilename',
      'sentAt',
      'optOutMarketing',
    ]
    expect(arg.channelId).toBe('ch-1')
    expect(Object.keys(arg).every((k) => permitidos.includes(k))).toBe(true)
    expect('organizationId' in arg).toBe(false)
    expect('organization_id' in arg).toBe(false)
    expect(
      Object.entries(arg)
        .filter(([k]) => k !== 'text')
        .map(([, v]) => v),
    ).not.toContain(OUTRA)
  })

  it('formato desconhecido entra como "other", sem texto, com unknown e avisa', async () => {
    const t = setup({ events: [msg({ text: '', mediaKind: 'none', unknownFormat: true })] })
    expect((await t.call()).status).toBe(200)
    const arg = t.db.ingestInbound.mock.calls[0]![0] as unknown as Record<string, unknown>
    expect(arg.mediaKind).toBe('other')
    expect(arg.text).toBe('')
    expect(arg.mediaMeta).toMatchObject({ unknown: true })
    expect(t.onWarn).toHaveBeenCalledWith('unknown_format', expect.any(Object))
  })
})

describe('classifyEvent', () => {
  const casos: [InboundEvent, string][] = [
    [msg(), 'inbound_message'],
    [
      {
        type: 'message_from_owner',
        externalId: 'E2',
        address: { kind: 'phone', value: '+351910000001' },
        text: 'fala humana pelo celular',
        sentAt: SENT,
      },
      'owner_message',
    ],
    [{ type: 'reaction', externalId: 'E3' }, 'reaction'],
    [{ type: 'message_edited', externalId: 'E4' }, 'edited'],
    [{ type: 'message_deleted', externalId: 'E5' }, 'deleted'],
    [{ type: 'status', externalId: 'E6', status: 'read' }, 'status'],
    [{ type: 'session', status: 'connected', phoneE164: '+351910000099' }, 'session'],
    [{ type: 'ignored', externalId: 'E8', errorCode: 'group' }, 'ignored'],
  ]
  it.each(casos)('%j', (ev, esperado) => {
    expect(classifyEvent(ev)).toBe(esperado)
  })
})

describe('handleWebhook: só mensagem, status e sessão têm efeito', () => {
  it.each([
    [{ type: 'reaction', externalId: 'E3' }, 'reaction'],
    [{ type: 'message_edited', externalId: 'E4' }, 'message_edited'],
    [{ type: 'message_deleted', externalId: 'E5' }, 'message_deleted'],
    [
      {
        type: 'message_from_owner',
        externalId: 'E2',
        address: { kind: 'phone', value: '+351910000001' },
        text: 'oi',
        sentAt: SENT,
      },
      'message_from_owner',
    ],
  ] as [InboundEvent, string][])(
    '%j: só registra accepted, sem ingerir nem despachar',
    async (ev, tipo) => {
      const t = setup({ events: [ev] })
      expect((await t.call()).status).toBe(200)
      expect(t.db.ingestInbound).not.toHaveBeenCalled()
      expect(t.db.markOutboundByExternal).not.toHaveBeenCalled()
      expect(t.db.setChannelSession).not.toHaveBeenCalled()
      expect(t.afterIngest.dispatch).not.toHaveBeenCalled()
      expect(events(t)).toEqual([expect.objectContaining({ outcome: 'accepted', eventType: tipo })])
    },
  )

  it('status: código de erro fora do formato curto não vai cru ao banco', async () => {
    const t = setup({
      events: [{ type: 'status', externalId: 'E7', status: 'failed', errorCode: 'ERR 131026.x' }],
    })
    expect((await t.call()).status).toBe(200)
    expect(t.db.markOutboundByExternal).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'provider_error' }),
    )
  })

  it('status: marca a saída pelo id externo naquele canal e registra accepted', async () => {
    const t = setup({
      events: [{ type: 'status', externalId: 'E6', status: 'failed', errorCode: 'no_whatsapp' }],
    })
    expect((await t.call()).status).toBe(200)
    expect(t.db.markOutboundByExternal).toHaveBeenCalledWith({
      channelId: 'ch-1',
      externalId: 'E6',
      status: 'failed',
      errorCode: 'no_whatsapp',
    })
    expect(t.db.ingestInbound).not.toHaveBeenCalled()
    expect(events(t)).toEqual([expect.objectContaining({ outcome: 'accepted' })])
  })

  it('ignorado pelo adaptador: vira evento ignored com o motivo, sem efeito', async () => {
    const t = setup({ events: [{ type: 'ignored', externalId: 'E8', errorCode: 'group' }] })
    expect((await t.call()).status).toBe(200)
    expect(t.db.ingestInbound).not.toHaveBeenCalled()
    expect(t.db.setChannelSession).not.toHaveBeenCalled()
    expect(t.db.markOutboundByExternal).not.toHaveBeenCalled()
    expect(events(t)).toEqual([
      expect.objectContaining({ outcome: 'ignored', externalId: 'E8', errorCode: 'group' }),
    ])
  })

  it('sessão: atualiza o estado do canal e registra accepted', async () => {
    const t = setup({
      events: [{ type: 'session', status: 'connected', phoneE164: '+351910000099' }],
    })
    expect((await t.call()).status).toBe(200)
    expect(t.db.setChannelSession).toHaveBeenCalledWith('ch-1', 'connected', '+351910000099')
    expect(events(t)).toEqual([expect.objectContaining({ outcome: 'accepted' })])
  })
})

describe('handleWebhook: erros do banco', () => {
  it('erro transitório: 503 com Retry-After: 5, sem detalhe', async () => {
    const t = setup()
    t.db.ingestInbound.mockRejectedValue(new ChannelDbError('timeout sk-555', true))
    const out = await t.call()
    expect(out).toEqual({ status: 503, headers: { 'Retry-After': '5' } })
  })

  it('erro transitório ao buscar o canal também vira 503', async () => {
    const t = setup()
    t.db.findChannelByTokenHash.mockRejectedValue(new ChannelDbError('banco fora', true))
    expect(await t.call()).toEqual({ status: 503, headers: { 'Retry-After': '5' } })
  })

  it('erro permanente: evento failed sem a mensagem do erro; segue para o próximo; 200', async () => {
    const t = setup({ events: [msg({ externalId: 'E1' }), msg({ externalId: 'E2' })] })
    t.db.ingestInbound.mockRejectedValueOnce(
      new ChannelDbError('detalhe interno sk-999', false, 'bad_data'),
    )
    const out = await t.call()
    expect(out).toEqual({ status: 200 })
    expect(t.db.ingestInbound).toHaveBeenCalledTimes(2)
    const ev = events(t)
    expect(ev[0]).toMatchObject({ outcome: 'failed', externalId: 'E1' })
    expect(ev[1]).toMatchObject({ outcome: 'accepted', externalId: 'E2' })
    expect(JSON.stringify(ev)).not.toContain('sk-999')
    expect(JSON.stringify(ev)).not.toContain('detalhe interno')
    expect(String(ev[0]!.errorCode ?? '')).toMatch(/^[a-z0-9_]{1,40}$/)
  })

  it('pós-ingestão que lança não derruba a resposta', async () => {
    const t = setup()
    t.afterIngest.dispatch.mockRejectedValue(new Error('IA fora'))
    expect((await t.call()).status).toBe(200)
  })
})
