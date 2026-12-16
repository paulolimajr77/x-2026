// Cliente HTTP do WAHA (motor NOWEB). A chave vai só no cabeçalho; o erro é só um código
// curto (nunca o corpo da resposta, a causa ou a chave).
import { externalIdForms, extractExternalId } from './normalize'

const SEND_TEXT = '/api/sendText'
// Falhas de rede em que o pedido nem chegou a sair: só estas deixam repetir um envio.
const NEVER_LEFT = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  // Certificado recusado no aperto de mão.
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_ISSUER_CERT',
  'CERT_NOT_YET_VALID',
])

// Porte do Deskcomm (statusHttpDoErroWaha e restrição do número): 463 (Reachout Timelock) e
// 475 (Message Capping) vêm no corpo de um 500.
const NUMBER_RESTRICTED = /server returned error\s+(463|475)\b/i

/** `Retry-After` em segundos; ausente ou torto: quem lê usa o padrão. */
function retryAfterMs(res: Response): number | undefined {
  const seconds = Number(res.headers.get('retry-after'))
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined
}

export class WahaError extends Error {
  constructor(
    readonly code: string,
    /** 463 ou 475 quando o número foi restringido. */
    readonly detail?: string,
    readonly retryAfterMs?: number,
  ) {
    super(code)
    this.name = 'WahaError'
  }
}

/** "351...@c.us" (ou "@s.whatsapp.net", com ou sem ":aparelho") -> "+351..."; outro formato: null. */
export function phoneFromJid(jid: unknown): string | null {
  if (typeof jid !== 'string') return null
  const digits = /^(\d+)(?::\d+)?@(?:c\.us|s\.whatsapp\.net)$/.exec(jid)?.[1]
  return digits ? `+${digits}` : null
}

/** Id da mensagem sem o prefixo composto ("true_<chat>_<id>" -> "<id>"). */
export function canonicalMessageId(value: unknown): string | null {
  const id = extractExternalId(value)
  return id ? externalIdForms(id).at(-1)! : null
}

export type WahaSessionState = {
  name: string
  status: string
  me: Record<string, unknown> | null
  config: Record<string, unknown>
}

export function createWahaClient(
  server: { baseUrl: string; apiKey: string },
  fetchImpl: typeof fetch = fetch,
) {
  const base = server.baseUrl.replace(/\/+$/, '')
  const enc = encodeURIComponent

  async function call<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    read: (res: Response) => Promise<T>,
    body?: unknown,
    accept = 'application/json',
  ): Promise<T> {
    const headers: Record<string, string> = { 'X-Api-Key': server.apiKey, Accept: accept }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    try {
      const res = await fetchImpl(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) {
        // Envio com 5xx: ninguém sabe se saiu antes de o WAHA falhar. O corpo nunca vai no erro.
        if (path === SEND_TEXT && res.status >= 500) {
          const text = await res.text().catch(() => '')
          const restricted = NUMBER_RESTRICTED.exec(text)?.[1]
          throw new WahaError(restricted ? 'number_restricted' : 'send_unconfirmed', restricted)
        }
        // "Vá devagar": o WhatsApp recusou antes de mandar, então repetir não duplica.
        if (path === SEND_TEXT && res.status === 429) {
          throw new WahaError('throttled', undefined, retryAfterMs(res))
        }
        throw new WahaError(`waha_http_${res.status}`)
      }
      return await read(res)
    } catch (error) {
      if (error instanceof WahaError) throw error
      const cause = String((error as { cause?: { code?: unknown } }).cause?.code)
      // Envio que pode ter chegado (tempo esgotado, resposta perdida): quem lê não repete.
      throw new WahaError(
        path === SEND_TEXT && !NEVER_LEFT.has(cause) ? 'send_unconfirmed' : 'waha_unreachable',
      )
    }
  }

  const json = async (res: Response) => (await res.json()) as Record<string, unknown>
  const nothing = async () => {}
  const post = (path: string, body?: unknown) => call('POST', path, nothing, body)
  const session = (name: string) => `/api/sessions/${enc(name)}`

  return {
    /** Só confere se o servidor responde e aceita a chave. */
    ping: () => call('GET', '/api/sessions', nothing),

    startSession: (name: string, webhookUrl: string, hmacKey: string, proxy?: object | null) =>
      post('/api/sessions', {
        name,
        start: true,
        config: {
          ...(proxy ? { proxy } : {}),
          webhooks: [
            {
              url: webhookUrl,
              events: ['message.any', 'message.ack', 'session.status'],
              hmac: { key: hmacKey },
            },
          ],
          ignore: { groups: true, status: true, channels: true, broadcast: true },
        },
      }),

    /** null = a sessão não existe no servidor. */
    async getSession(name: string): Promise<{ status: string; phone: string | null } | null> {
      try {
        const data = await call('GET', session(name), json)
        const me = data.me as { id?: unknown } | null | undefined
        return { status: String(data.status), phone: phoneFromJid(me?.id) }
      } catch (error) {
        if (error instanceof WahaError && error.code === 'waha_http_404') return null
        throw error
      }
    },

    /** Todas as sessões do servidor, com o status real (o vigia). */
    async listSessions(): Promise<WahaSessionState[]> {
      const data: unknown = await call('GET', '/api/sessions?all=true', (res) => res.json())
      if (!Array.isArray(data)) throw new WahaError('waha_bad_response')
      return (data as Record<string, unknown>[]).map((s) => ({
        name: String(s.name),
        status: String(s.status),
        me: s.me && typeof s.me === 'object' ? (s.me as Record<string, unknown>) : null,
        config:
          s.config && typeof s.config === 'object' ? (s.config as Record<string, unknown>) : {},
      }))
    },

    /** Troca a configuração inteira da sessão (o WAHA reinicia a sessão). */
    updateSessionConfig: (name: string, config: object) =>
      call('PUT', session(name), nothing, { name, config }),

    getQr: (name: string) =>
      call(
        'GET',
        `/api/${enc(name)}/auth/qr`,
        async (res) =>
          `data:image/png;base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`,
        undefined,
        'image/png',
      ),

    async requestPairingCode(name: string, phoneDigits: string): Promise<string> {
      const data = await call('POST', `/api/${enc(name)}/auth/request-code`, json, {
        phoneNumber: phoneDigits,
      })
      return String(data.code)
    },

    start: (name: string) => post(`${session(name)}/start`),
    restart: (name: string) => post(`${session(name)}/restart`),
    logout: (name: string) => post(`${session(name)}/logout`),
    deleteSession: (name: string) => call('DELETE', session(name), nothing),

    async checkExists(name: string, phoneDigits: string): Promise<string | null> {
      const query = new URLSearchParams({ phone: phoneDigits, session: name })
      const data = await call('GET', `/api/contacts/check-exists?${query}`, json)
      return data.numberExists === true && typeof data.chatId === 'string' ? data.chatId : null
    },

    async sendText(name: string, chatId: string, text: string, replyTo?: string | null) {
      const data = await call('POST', SEND_TEXT, json, {
        session: name,
        chatId,
        text,
        ...(replyTo ? { reply_to: replyTo } : {}),
      })
      const id = canonicalMessageId(data)
      // Aceitou e não disse o id: saiu.
      if (!id) throw new WahaError('send_unconfirmed')
      return id
    },

    setTyping: (name: string, chatId: string, on: boolean) =>
      post(`/api/${on ? 'startTyping' : 'stopTyping'}`, { session: name, chatId }),
    sendSeen: (name: string, chatId: string) => post('/api/sendSeen', { session: name, chatId }),
    deleteMessage: (name: string, chatId: string, id: string) =>
      call('DELETE', `/api/${enc(name)}/chats/${enc(chatId)}/messages/${enc(id)}`, nothing),
  }
}
