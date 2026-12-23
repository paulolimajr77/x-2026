// WAHA de mentira para o E2E: guarda as sessões que o app cria, responde como o servidor de
// verdade no que o app usa e manda webhooks assinados para o app. Só 127.0.0.1, porta aleatória.
import { createHmac } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+XxL0NwAAAABJRU5ErkJggg==',
  'base64',
)

type Session = {
  status: string
  me: { id: string } | null
  webhook: { url: string; hmac?: { key: string } }
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  const text = Buffer.concat(chunks).toString('utf8')
  return text ? (JSON.parse(text) as Record<string, unknown>) : {}
}

export async function startWahaFake(apiKey: string) {
  const sessions = new Map<string, Session>()
  let sent = 0
  const actions: string[] = []
  const texts: { session: string; chatId: string; text: string }[] = []

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const reply = (status: number, body?: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(body === undefined ? '' : JSON.stringify(body))
    }
    if (req.headers['x-api-key'] !== apiKey) return reply(401)
    const url = new URL(req.url ?? '/', 'http://waha')
    const path = url.pathname
    const body = req.method === 'POST' ? await readJson(req) : {}

    if (req.method === 'POST' && path === '/api/sessions') {
      const config = body.config as { webhooks: Session['webhook'][] }
      sessions.set(String(body.name), {
        status: 'SCAN_QR_CODE',
        me: null,
        webhook: config.webhooks[0]!,
      })
      return reply(201, { name: body.name, status: 'STARTING' })
    }
    // O vigia do worker lê todas de uma vez.
    if (req.method === 'GET' && path === '/api/sessions') {
      return reply(
        200,
        [...sessions].map(([name, s]) => ({ name, status: s.status, me: s.me, config: {} })),
      )
    }
    const own = /^\/api\/sessions\/([^/]+)(?:\/(start|restart|logout))?$/.exec(path)
    if (own) {
      const session = sessions.get(own[1]!)
      if (!session) return reply(404)
      if (req.method === 'DELETE') sessions.delete(own[1]!)
      else if (own[2]) {
        actions.push(own[2])
        session.status = own[2] === 'logout' ? 'STOPPED' : 'SCAN_QR_CODE'
        session.me = null
      }
      return reply(200, { name: own[1], status: session.status, me: session.me })
    }
    if (/^\/api\/[^/]+\/auth\/qr$/.test(path)) {
      res.writeHead(200, { 'content-type': 'image/png' })
      return res.end(PNG)
    }
    if (/^\/api\/[^/]+\/auth\/request-code$/.test(path)) return reply(201, { code: 'ABCD-1234' })
    if (path === '/api/contacts/check-exists') {
      return reply(200, { numberExists: true, chatId: `${url.searchParams.get('phone')}@c.us` })
    }
    if (path === '/api/startTyping' || path === '/api/stopTyping') return reply(201, {})
    if (path === '/api/sendText') {
      sent += 1
      texts.push({
        session: String(body.session),
        chatId: String(body.chatId),
        text: String(body.text),
      })
      return reply(201, { id: `true_${String(body.chatId)}_FAKE${sent}` })
    }
    // O arquivo de uma mídia recebida (2.1r): o app só segue o caminho, sobre este servidor.
    if (req.method === 'GET' && /^\/api\/files\/[^/]+\/[^/]+$/.test(path)) {
      res.writeHead(200, { 'content-type': 'image/png' })
      return res.end(PNG)
    }
    return reply(404)
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      res.writeHead(500)
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const session = (name: string) => {
    const found = sessions.get(name)
    if (!found) throw new Error(`sessão ${name} não foi criada no WAHA falso`)
    return found
  }

  return {
    url,
    sessionNames: () => [...sessions.keys()],
    session,
    /** Os pedidos de start, restart e logout, na ordem. */
    sessionActions: () => [...actions],
    /** Os textos que o app (ou o worker) mandou enviar, na ordem. */
    sentTexts: () => [...texts],
    /** Cria uma sessão já pronta, como se o app a tivesse ligado. */
    addSession(name: string) {
      sessions.set(name, { status: 'WORKING', me: null, webhook: { url: '' } })
    },
    setStatus(name: string, status: string, phone = '351910000001') {
      const s = session(name)
      s.status = status
      s.me = status === 'WORKING' ? { id: `${phone}@c.us` } : null
    },
    /** POSTa um message.any no app (o caminho vem da URL configurada) e devolve o status. */
    async sendInbound(
      appUrl: string,
      name: string,
      message: { id: string; from: string; body: string; remoteJidAlt?: string },
      signature: 'valid' | 'wrong' | 'none' = 'valid',
    ): Promise<number> {
      const { webhook } = session(name)
      const path = new URL(webhook.url).pathname
      if (!path.startsWith('/api/webhooks/waha/')) throw new Error(`caminho inesperado: ${path}`)
      const raw = JSON.stringify({
        event: 'message.any',
        session: name,
        engine: 'NOWEB',
        payload: {
          id: `false_${message.from}_${message.id}`,
          timestamp: Math.floor(Date.now() / 1000),
          from: message.from,
          fromMe: false,
          body: message.body,
          hasMedia: false,
          _data: {
            key: { remoteJid: message.from, remoteJidAlt: message.remoteJidAlt },
            pushName: 'Paciente Teste',
          },
        },
      })
      const headers: Record<string, string> = { 'content-type': 'application/json' }
      if (signature !== 'none') {
        const key = signature === 'valid' ? webhook.hmac!.key : 'chave-errada'
        headers['x-webhook-hmac'] = createHmac('sha512', key).update(raw, 'utf8').digest('hex')
      }
      return (await fetch(new URL(path, appUrl), { method: 'POST', headers, body: raw })).status
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
