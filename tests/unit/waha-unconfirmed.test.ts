import { describe, expect, it, vi } from 'vitest'
import { createWahaAdapter } from '@/lib/channels/adapters/waha'
import type { ChannelDb } from '@/lib/channels/db'
import { sendOutbound } from '@/lib/channels/send'

// Envio em dobro: quando o pedido pode ter chegado ao WhatsApp e a resposta se perdeu, a falha
// não pode ser do tipo que oferece "Tentar de novo". Caminho real: cliente WAHA → adaptador →
// sendOutbound.
const ROW = {
  id: 'm-1',
  organizationId: 'org-a',
  status: 'queued',
  text: 'Olá',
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

async function send(fetchImpl: typeof fetch) {
  const markOutbound = vi.fn<ChannelDb['markOutbound']>(async () => {})
  const db = {
    getOutboundMessage: async () => ROW,
    getChannelSecret: async () => null,
    markOutbound,
  } as unknown as ChannelDb
  const adapter = createWahaAdapter({
    fetchImpl,
    loadRuntime: async () => ({ baseUrl: 'http://waha:3000', apiKey: 'k', session: 's1' }),
  })
  const result = await sendOutbound(db, 'm-1', { getAdapter: () => adapter, decrypt: () => '' })
  return { result, markOutbound }
}

async function errorCodeFor(fetchImpl: typeof fetch) {
  return (await send(fetchImpl)).markOutbound.mock.calls.at(-1)?.[0].errorCode
}

const throws = (error: Error) =>
  vi.fn<typeof fetch>(async () => {
    throw error
  })
const network = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } })
const reply = (status: number, body = '') =>
  vi.fn<typeof fetch>(async () => new Response(body, { status }))
// Corpo real da recusa do WhatsApp, como o WAHA devolve (porte do teste do Deskcomm).
const refusal = (code: number) =>
  JSON.stringify({ statusCode: 500, exception: { message: `server returned error ${code}` } })

describe('envio que pode ter chegado ao paciente', () => {
  it.each([
    ['tempo esgotado', throws(new DOMException('timeout', 'TimeoutError'))],
    ['ligação cortada depois de enviar', throws(network('ECONNRESET'))],
    ['resposta ilegível', vi.fn<typeof fetch>(async () => new Response('<html>'))],
    ['aceite sem id', vi.fn<typeof fetch>(async () => Response.json({}))],
  ])('%s: send_unconfirmed', async (_, fetchImpl) => {
    await expect(errorCodeFor(fetchImpl)).resolves.toBe('send_unconfirmed')
  })

  // Porte do Deskcomm: com 5xx ninguém sabe se o WhatsApp aceitou antes de o WAHA falhar.
  it.each([
    ['500 sem corpo', reply(500)],
    ['500 com outro código do WhatsApp', reply(500, refusal(479))],
    ['502 do proxy', reply(502, '<html>Bad gateway</html>')],
    ['503', reply(503)],
    ['463 só no texto, sem a recusa do WhatsApp', reply(500, 'pedido 463 falhou')],
  ])('%s: send_unconfirmed', async (_, fetchImpl) => {
    await expect(errorCodeFor(fetchImpl)).resolves.toBe('send_unconfirmed')
  })

  it.each([463, 475])('500 com a restrição %i do número: falha própria', async (code) => {
    await expect(errorCodeFor(reply(500, refusal(code)))).resolves.toBe('number_restricted')
  })

  it.each([401, 422])('%i é recusa clara: nada saiu, continua repetível', async (status) => {
    await expect(errorCodeFor(reply(status))).resolves.toBe(`waha_http_${status}`)
  })

  it('429 é "vá devagar": nada saiu e a mensagem continua na fila', async () => {
    const { result, markOutbound } = await send(reply(429))
    expect(result).toMatchObject({ ok: false, reason: 'throttled' })
    expect(markOutbound.mock.calls.map(([call]) => call.status)).not.toContain('failed')
  })

  it.each([
    'ECONNREFUSED',
    'ENOTFOUND',
    'EAI_AGAIN',
    'UND_ERR_CONNECT_TIMEOUT',
    // Certificado recusado no aperto de mão: nada saiu.
    'CERT_HAS_EXPIRED',
    'DEPTH_ZERO_SELF_SIGNED_CERT',
    'SELF_SIGNED_CERT_IN_CHAIN',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'ERR_TLS_CERT_ALTNAME_INVALID',
    'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    'UNABLE_TO_GET_ISSUER_CERT',
    'CERT_NOT_YET_VALID',
  ])('não chegou a sair (%s): continua repetível', async (code) => {
    await expect(errorCodeFor(throws(network(code)))).resolves.toBe('waha_unreachable')
  })
})
