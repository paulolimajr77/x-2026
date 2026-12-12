import { describe, expect, it, vi } from 'vitest'
import { ChannelDbError, type ChannelDb, type OutboundRow } from '@/lib/channels/db'
import { sendOutbound } from '@/lib/channels/send'
import type { ChannelAdapter } from '@/lib/channels/types'

const ROW: OutboundRow = {
  id: 'm-1',
  organizationId: 'org-a',
  status: 'queued',
  text: 'Olá',
  direction: 'out',
  replyToExternalId: 'R1',
  channel: {
    id: 'ch-1',
    organizationId: 'org-a',
    kind: 'whatsapp_waha',
    status: 'connected',
    phoneE164: '+351910000099',
    config: { session: 'x' },
  },
  to: { kind: 'phone', value: '+351910000001' },
}

function setup(
  over: {
    row?: OutboundRow | null
    send?: ChannelAdapter['sendText']
    secret?: string | null
  } = {},
) {
  const db = {
    getOutboundMessage: vi.fn(async () => ('row' in over ? over.row! : ROW)),
    getChannelSecret: vi.fn(async () => ('secret' in over ? over.secret! : 'cipher')),
    markOutbound: vi.fn<ChannelDb['markOutbound']>(async () => {}),
  }
  const sendText = vi.fn(over.send ?? (async () => ({ externalId: 'ext-1' })))
  const adapter = {
    kind: 'whatsapp_waha',
    verify: () => true,
    parse: () => [],
    sendText,
  } as ChannelAdapter
  const decrypt = vi.fn(() => 'plain-secret')
  const getAdapter = vi.fn(() => adapter)
  const deps = { getAdapter, decrypt }
  return {
    db,
    sendText,
    decrypt,
    getAdapter,
    deps,
    call: () => sendOutbound(db as unknown as ChannelDb, 'm-1', deps),
  }
}

describe('sendOutbound', () => {
  it('envia, usa o organizationId da linha e marca como enviada', async () => {
    const t = setup()
    await expect(t.call()).resolves.toMatchObject({ ok: true })
    expect(t.db.getOutboundMessage).toHaveBeenCalledWith('m-1')
    expect(t.decrypt).toHaveBeenCalledWith('cipher', 'channel:org-a:ch-1')
    expect(t.sendText).toHaveBeenCalledTimes(1)
    const [runtime, to, text, opts] = t.sendText.mock.calls[0] as unknown as [
      Record<string, unknown>,
      unknown,
      string,
      unknown,
    ]
    expect(runtime).toMatchObject({
      id: 'ch-1',
      organizationId: 'org-a',
      kind: 'whatsapp_waha',
      phoneE164: '+351910000099',
      secret: 'plain-secret',
    })
    expect(to).toEqual(ROW.to)
    expect(text).toBe('Olá')
    expect(opts).toEqual({ replyToExternalId: 'R1' })
    expect(t.db.markOutbound).toHaveBeenCalledWith({
      messageId: 'm-1',
      status: 'sent',
      externalId: 'ext-1',
      errorCode: null,
    })
  })

  it('sem segredo no canal: runtime.secret é nulo e nada é decifrado', async () => {
    const t = setup({ secret: null })
    await t.call()
    expect(t.decrypt).not.toHaveBeenCalled()
    expect((t.sendText.mock.calls[0] as unknown as [{ secret: unknown }])[0].secret).toBeNull()
  })

  it('mensagem que não existe ou é de entrada: not_found, sem enviar', async () => {
    const a = setup({ row: null })
    await expect(a.call()).resolves.toEqual({ ok: false, reason: 'not_found' })
    const b = setup({ row: { ...ROW, direction: 'in' } })
    await expect(b.call()).resolves.toEqual({ ok: false, reason: 'not_found' })
    expect(a.sendText).not.toHaveBeenCalled()
    expect(b.sendText).not.toHaveBeenCalled()
    expect(b.db.markOutbound).not.toHaveBeenCalled()
  })

  it.each(['sent', 'delivered', 'read', 'failed', 'draft'])(
    'mensagem já "%s": não chama o adaptador (envio nunca duplica)',
    async (status) => {
      const t = setup({ row: { ...ROW, status } })
      await expect(t.call()).resolves.toEqual({ ok: true, reason: 'already_processed' })
      expect(t.sendText).not.toHaveBeenCalled()
      expect(t.db.markOutbound).not.toHaveBeenCalled()
    },
  )

  it('erro do provedor: failed com código curto, sem vazar o corpo', async () => {
    const t = setup({
      send: async () => {
        throw new Error('corpo secreto do provedor sk-123')
      },
    })
    const out = await t.call()
    expect(out.ok).toBe(false)
    const arg = t.db.markOutbound.mock.calls[0]![0] as unknown as Record<string, unknown>
    expect(arg).toMatchObject({ messageId: 'm-1', status: 'failed', errorCode: 'send_failed' })
    const dump = JSON.stringify([arg, out])
    expect(dump).not.toContain('secreto')
    expect(dump).not.toContain('sk-123')
  })

  it('erro com .code válido vira o código do erro', async () => {
    const t = setup({
      send: async () => {
        throw Object.assign(new Error('429 corpo'), { code: 'rate_limited' })
      },
    })
    await t.call()
    expect(t.db.markOutbound).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed', errorCode: 'rate_limited' }),
    )
  })

  it.each(['Rate Limited!', 'x'.repeat(41), '', 'ação'])(
    'erro com .code inválido (%j) vira send_failed',
    async (code) => {
      const t = setup({
        send: async () => {
          throw Object.assign(new Error('corpo'), { code })
        },
      })
      await t.call()
      expect(t.db.markOutbound).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failed', errorCode: 'send_failed' }),
      )
    },
  )

  it('sem adaptador para o canal: failed no_adapter', async () => {
    const t = setup()
    t.getAdapter.mockReturnValue(undefined as never)
    await t.call()
    expect(t.db.markOutbound).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed', errorCode: 'no_adapter' }),
    )
  })

  it('erro transitório do banco ao marcar: deixa propagar', async () => {
    const t = setup()
    t.db.markOutbound.mockRejectedValue(new ChannelDbError('banco fora', true))
    await expect(t.call()).rejects.toBeInstanceOf(ChannelDbError)
  })
})
