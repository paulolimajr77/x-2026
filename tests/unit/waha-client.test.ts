import { describe, expect, it, vi } from 'vitest'
import { createWahaClient } from '@/lib/channels/waha-client'

const BASE = 'http://waha:3000'
const KEY = 'chave-secreta-do-waha'

function setup(reply: () => Response = () => Response.json({})) {
  const fetchImpl = vi.fn<typeof fetch>(async () => reply())
  const client = createWahaClient({ baseUrl: BASE, apiKey: KEY }, fetchImpl)
  const last = () => {
    const [url, init] = fetchImpl.mock.calls.at(-1)!
    return {
      url: String(url),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined,
      init: init!,
    }
  }
  return { client, last }
}

describe('cliente WAHA: segurança de cada chamada', () => {
  it('chave só no cabeçalho, com tempo limite e sem seguir redirecionamento', async () => {
    const t = setup()
    await t.client.restart('s1')
    expect(t.last().headers.get('x-api-key')).toBe(KEY)
    expect(t.last().url).not.toContain(KEY)
    expect(t.last().init.redirect).toBe('error')
    expect(t.last().init.signal).toBeInstanceOf(AbortSignal)
  })

  it('erro HTTP: código curto, sem corpo nem chave na mensagem', async () => {
    const t = setup(() => new Response(`detalhe ${KEY}`, { status: 500 }))
    const error = await t.client.start('s1').catch((e: unknown) => e as Error)
    expect(error).toMatchObject({ code: 'waha_http_500' })
    expect(JSON.stringify(error) + String(error)).not.toContain(KEY)
    expect(String(error)).not.toContain('detalhe')
  })

  it('servidor fora: waha_unreachable, sem a causa na mensagem', async () => {
    const t = setup(() => {
      throw new TypeError(`connect ECONNREFUSED ${KEY}`)
    })
    const error = await t.client.start('s1').catch((e: unknown) => e as Error)
    expect(error).toMatchObject({ code: 'waha_unreachable' })
    expect(String(error)).not.toContain('ECONNREFUSED')
  })
})

describe('cliente WAHA: chamadas', () => {
  it('startSession cria a sessão com webhook assinado, ignorando grupos e afins', async () => {
    const t = setup()
    await t.client.startSession('s1', 'http://app:3000/api/webhooks/waha/tok', 'chave-hmac')
    expect(t.last().url).toBe(`${BASE}/api/sessions`)
    expect(t.last().method).toBe('POST')
    expect(t.last().body).toEqual({
      name: 's1',
      start: true,
      config: {
        webhooks: [
          {
            url: 'http://app:3000/api/webhooks/waha/tok',
            events: ['message.any', 'message.ack', 'session.status'],
            hmac: { key: 'chave-hmac' },
          },
        ],
        ignore: { groups: true, status: true, channels: true, broadcast: true },
      },
    })
  })

  it('getSession devolve estado e telefone', async () => {
    const t = setup(() => Response.json({ status: 'WORKING', me: { id: '351910000001@c.us' } }))
    expect(await t.client.getSession('s1')).toEqual({ status: 'WORKING', phone: '+351910000001' })
    expect(t.last().url).toBe(`${BASE}/api/sessions/s1`)
  })

  it('getSession: sem telefone ainda, e sessão que não existe', async () => {
    const t = setup(() => Response.json({ status: 'SCAN_QR_CODE', me: null }))
    expect(await t.client.getSession('s1')).toEqual({ status: 'SCAN_QR_CODE', phone: null })
    const gone = setup(() => new Response(null, { status: 404 }))
    expect(await gone.client.getSession('s1')).toBeNull()
  })

  it('getQr devolve a imagem como data URL', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47])
    const t = setup(() => new Response(png, { headers: { 'content-type': 'image/png' } }))
    expect(await t.client.getQr('s1')).toBe(`data:image/png;base64,${png.toString('base64')}`)
    expect(t.last().url).toBe(`${BASE}/api/s1/auth/qr`)
    expect(t.last().headers.get('accept')).toBe('image/png')
  })

  it('requestPairingCode', async () => {
    const t = setup(() => Response.json({ code: 'ABCD-1234' }))
    expect(await t.client.requestPairingCode('s1', '351910000001')).toBe('ABCD-1234')
    expect(t.last().url).toBe(`${BASE}/api/s1/auth/request-code`)
    expect(t.last().body).toEqual({ phoneNumber: '351910000001' })
  })

  it.each([
    ['restart', 'POST', '/api/sessions/s1/restart'],
    ['start', 'POST', '/api/sessions/s1/start'],
    ['logout', 'POST', '/api/sessions/s1/logout'],
    ['deleteSession', 'DELETE', '/api/sessions/s1'],
  ] as const)('%s', async (name, method, path) => {
    const t = setup()
    await t.client[name]('s1')
    expect([t.last().method, t.last().url]).toEqual([method, `${BASE}${path}`])
  })

  it('checkExists devolve o chatId ou null', async () => {
    const t = setup(() => Response.json({ numberExists: true, chatId: '351910000001@c.us' }))
    expect(await t.client.checkExists('s1', '351910000001')).toBe('351910000001@c.us')
    const url = new URL(t.last().url)
    expect(url.pathname).toBe('/api/contacts/check-exists')
    expect(Object.fromEntries(url.searchParams)).toEqual({ phone: '351910000001', session: 's1' })
    const none = setup(() => Response.json({ numberExists: false }))
    expect(await none.client.checkExists('s1', '351910000001')).toBeNull()
  })

  it('sendText aceita o id aninhado em key (formato do NOWEB)', async () => {
    const t = setup(() => Response.json({ key: { id: '3EB0KEY' } }))
    expect(await t.client.sendText('s1', '351910000001@c.us', 'oi')).toBe('3EB0KEY')
  })

  it('sendText devolve o id canônico; reply_to só quando há resposta', async () => {
    const t = setup(() => Response.json({ id: 'true_351910000001@c.us_3EB0ABC' }))
    expect(await t.client.sendText('s1', '351910000001@c.us', 'oi')).toBe('3EB0ABC')
    expect(t.last().url).toBe(`${BASE}/api/sendText`)
    expect(t.last().body).toEqual({ session: 's1', chatId: '351910000001@c.us', text: 'oi' })
    await t.client.sendText('s1', '351910000001@c.us', 'oi', '3EB0ORIG')
    expect(t.last().body).toMatchObject({ reply_to: '3EB0ORIG' })
  })

  it.each([
    [true, '/api/startTyping'],
    [false, '/api/stopTyping'],
  ])('setTyping(%s)', async (on, path) => {
    const t = setup()
    await t.client.setTyping('s1', '351910000001@c.us', on)
    expect(t.last().url).toBe(`${BASE}${path}`)
    expect(t.last().body).toEqual({ session: 's1', chatId: '351910000001@c.us' })
  })

  it('sendSeen', async () => {
    const t = setup()
    await t.client.sendSeen('s1', '351910000001@c.us')
    expect(t.last().url).toBe(`${BASE}/api/sendSeen`)
    expect(t.last().body).toEqual({ session: 's1', chatId: '351910000001@c.us' })
  })

  it('deleteMessage codifica chat e mensagem no caminho', async () => {
    const t = setup()
    await t.client.deleteMessage('s1', '351910000001@c.us', 'a/b?c')
    expect(t.last().method).toBe('DELETE')
    expect(t.last().url).toBe(
      `${BASE}/api/s1/chats/${encodeURIComponent('351910000001@c.us')}/messages/a%2Fb%3Fc`,
    )
  })
})
