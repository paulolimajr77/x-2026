// Saída segura (2.6). Sem rede: node:https.request é trocado por um falso que se comporta como o
// Node: chama a opção `lookup` para conectar (menos em IP literal) e só então "envia" o pedido.
// `net.sent` guarda o que teria saído (com a chave), e para qual endereço.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BlockedDestinationError, createPublicFetch, isPublicAddress } from '@/lib/net/public-fetch'

const net = vi.hoisted(() => ({
  requests: 0,
  sent: [] as { host: string; addresses: string[]; headers: string }[],
  reply: {
    status: 200,
    headers: {} as Record<string, string>,
    body: '{"ok":true}',
    silent: false,
  },
}))

vi.mock('node:https', async () => {
  const { EventEmitter } = await import('node:events')
  const { PassThrough } = await import('node:stream')
  const { isIP } = await import('node:net')

  type Address = { address: string }
  type Options = {
    host?: string
    hostname?: string
    servername?: string
    headers?: unknown
    timeout?: number
    signal?: AbortSignal
    lookup?: (
      host: string,
      opts: { all: boolean },
      cb: (err: Error | null, address: string | Address[]) => void,
    ) => void
  }

  function request(first: unknown, second?: unknown, third?: unknown) {
    net.requests++
    const fromUrl = typeof first === 'string' || first instanceof URL
    const options: Options = fromUrl
      ? {
          hostname: new URL(first as string).hostname,
          ...(typeof second === 'object' ? (second as Options) : {}),
        }
      : (first as Options)
    const callback = [second, third].find((a) => typeof a === 'function') as
      ((res: unknown) => void) | undefined
    const target = (options.hostname ?? options.host ?? '').replace(/^\[|\]$/g, '')
    const extraHeaders: Record<string, unknown> = {}
    let timer: ReturnType<typeof setTimeout> | undefined
    let response: InstanceType<typeof PassThrough> | undefined

    const req = Object.assign(new EventEmitter(), {
      destroyed: false,
      write: () => true,
      setHeader: (name: string, value: unknown) => {
        extraHeaders[name] = value
      },
      setTimeout: (ms: number, cb?: () => void) => {
        if (cb) req.once('timeout', cb)
        timer = setTimeout(() => req.emit('timeout'), ms)
        return req
      },
      destroy: (error?: Error) => {
        if (req.destroyed) return req
        req.destroyed = true
        clearTimeout(timer)
        if (response) response.destroy(error)
        else req.emit('error', error ?? new Error('socket hang up'))
        return req
      },
      abort: () => req.destroy(),
      end: () => {
        process.nextTick(start)
        return req
      },
    })
    if (callback) req.once('response', callback)
    options.signal?.addEventListener('abort', () => req.destroy(new Error('aborted')))

    function deliver(addresses: string[]) {
      if (req.destroyed) return
      net.sent.push({
        host: options.servername || target,
        addresses,
        headers: JSON.stringify([options.headers, extraHeaders]),
      })
      if (net.reply.silent) {
        if (options.timeout) timer = setTimeout(() => req.emit('timeout'), options.timeout)
        return
      }
      response = Object.assign(new PassThrough(), {
        statusCode: net.reply.status,
        statusMessage: '',
        headers: net.reply.headers,
        rawHeaders: Object.entries(net.reply.headers).flat(),
      })
      response.on('error', () => {})
      req.emit('response', response)
      response.end(net.reply.body)
    }

    function start() {
      if (req.destroyed) return
      if (isIP(target)) return deliver([target])
      if (!options.lookup) return deliver(['SEM LOOKUP PRÓPRIO'])
      options.lookup(target, { all: true }, (error, address) => {
        if (error) return void req.emit('error', error)
        deliver(Array.isArray(address) ? address.map((a) => a.address) : [address])
      })
    }

    return req
  }

  return { request, default: { request } }
})

const PUBLIC = '93.184.216.34'
const KEY = 'chave-ok-teste'
const withKey = { headers: { authorization: `Bearer ${KEY}` } }

type Options = NonNullable<Parameters<typeof createPublicFetch>[0]>

// Serve tanto ao estilo callback (node:dns) quanto ao de promessa (node:dns/promises).
// Cada chamada consome uma resposta; a última se repete.
function lookupOf(...answers: string[][]) {
  let call = 0
  return vi.fn((_host: string, opts: unknown, cb?: unknown) => {
    const found = answers[Math.min(call++, answers.length - 1)].map((address) => ({
      address,
      family: address.includes(':') ? 6 : 4,
    }))
    const done = [opts, cb].find((a) => typeof a === 'function') as
      ((error: null, result: typeof found) => void) | undefined
    if (done) return void done(null, found)
    return Promise.resolve(found)
  })
}

const fetchWith = (lookup = lookupOf([PUBLIC]), extra: Omit<Options, 'lookup'> = {}) =>
  createPublicFetch({ ...extra, lookup: lookup as unknown as Options['lookup'] })

beforeEach(() => {
  net.requests = 0
  net.sent.length = 0
  Object.assign(net.reply, { status: 200, headers: {}, body: '{"ok":true}', silent: false })
})
afterEach(() => vi.useRealTimers())

describe('isPublicAddress', () => {
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.0.1',
    '198.18.0.1',
    '224.0.0.1',
    '::1',
    'fc00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    '2001::1',
    '2001:db8::1',
  ])('%s não é público', (ip) => {
    expect(isPublicAddress(ip)).toBe(false)
  })

  it.each(['1.1.1.1', '2606:4700:4700::1111'])('%s é público', (ip) => {
    expect(isPublicAddress(ip)).toBe(true)
  })
})

describe('createPublicFetch', () => {
  it('endereço público: sai um pedido, com a chave, para o endereço conferido', async () => {
    const res = await fetchWith()('https://llm.exemplo.com/v1/models', withKey)
    expect(res).toBeInstanceOf(Response)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(net.sent).toHaveLength(1)
    expect(net.sent[0].addresses).toEqual([PUBLIC])
    expect(net.sent[0].host).toBe('llm.exemplo.com')
    expect(net.sent[0].headers).toContain(KEY)
  })

  it.each([
    ['no meio', [PUBLIC, '10.0.0.5', '1.1.1.1']],
    ['sozinho', ['169.254.169.254']],
    ['em IPv6', [PUBLIC, 'fc00::1']],
  ])('nome com endereço privado %s: recusado, nada sai', async (_label, addresses) => {
    const request = fetchWith(lookupOf(addresses))('https://llm.exemplo.com/v1', withKey)
    await expect(request).rejects.toBeInstanceOf(BlockedDestinationError)
    expect(net.sent).toEqual([])
  })

  it('a mensagem do erro traz só o host', async () => {
    const error: Error = await fetchWith(lookupOf(['10.0.0.5']))(
      'https://llm.exemplo.com/v1/segredo-no-caminho',
      withKey,
    ).then(
      () => new Error('não recusou'),
      (e: Error) => e,
    )
    expect(error.message).toContain('llm.exemplo.com')
    expect(error.message).not.toContain('segredo-no-caminho')
    expect(error.message).not.toContain(KEY)
  })

  it.each(['127.0.0.1', '169.254.169.254', '10.0.0.1', '[::1]', '2130706433'])(
    'IP privado %s na URL: recusado sem chamar lookup e sem sair nada',
    async (host) => {
      const lookup = lookupOf([PUBLIC])
      const request = fetchWith(lookup)(`https://${host}/v1`, withKey)
      await expect(request).rejects.toBeInstanceOf(BlockedDestinationError)
      expect(lookup).not.toHaveBeenCalled()
      expect(net.sent).toEqual([])
    },
  )

  it('nome que muda de IP depois da conferência: só conecta no que foi conferido', async () => {
    const request = fetchWith(lookupOf([PUBLIC], ['127.0.0.1']))(
      'https://llm.exemplo.com/v1',
      withKey,
    )
    const error = await request.then(
      () => null,
      (e: unknown) => e,
    )
    // Ou vai ao endereço público conferido, ou recusa; nunca ao privado.
    if (net.sent.length === 0) expect(error).toBeInstanceOf(BlockedDestinationError)
    for (const sent of net.sent) expect(sent.addresses).toEqual([PUBLIC])
  })

  it.each([301, 302, 303, 307, 308])(
    'resposta %i: recusada, sem segundo pedido',
    async (status) => {
      Object.assign(net.reply, { status, headers: { location: 'https://169.254.169.254/' } })
      await expect(fetchWith()('https://llm.exemplo.com/v1', withKey)).rejects.toThrow()
      expect(net.sent).toHaveLength(1)
      expect(net.requests).toBe(1)
    },
  )

  it('host da própria instalação (blockedHosts): recusado, nada sai', async () => {
    const guarded = fetchWith(lookupOf([PUBLIC]), {
      blockedHosts: ['app.exemplo.com', 'banco.exemplo.com'],
    })
    for (const url of ['https://app.exemplo.com/v1', 'https://BANCO.exemplo.com/v1']) {
      await expect(guarded(url, withKey)).rejects.toBeInstanceOf(BlockedDestinationError)
    }
    expect(net.sent).toEqual([])
  })

  it('ponto no fim do host é o mesmo host em blockedHosts: recusado, nada sai', async () => {
    const guarded = fetchWith(lookupOf([PUBLIC]), { blockedHosts: ['app.exemplo.com'] })
    const request = guarded('https://app.exemplo.com./v1', withKey)
    await expect(request).rejects.toBeInstanceOf(BlockedDestinationError)
    expect(net.sent).toEqual([])
  })

  it('http: recusado, nada sai', async () => {
    await expect(fetchWith()('http://llm.exemplo.com/v1', withKey)).rejects.toThrow()
    expect(net.requests).toBe(0)
  })

  it('estouro de tempo falha', async () => {
    net.reply.silent = true
    const slow = fetchWith(lookupOf([PUBLIC]), { timeoutMs: 30 })
    await expect(slow('https://llm.exemplo.com/v1')).rejects.toThrow()
  })

  it('o tempo padrão é de 15 segundos', async () => {
    vi.useFakeTimers()
    net.reply.silent = true
    let settled: string | undefined
    void fetchWith()('https://llm.exemplo.com/v1').then(
      () => (settled = 'ok'),
      () => (settled = 'falhou'),
    )
    await vi.advanceTimersByTimeAsync(14_000)
    expect(settled).toBeUndefined()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(settled).toBe('falhou')
  })

  const read = async (request: Promise<Response>) => (await request).text()

  it('resposta maior que maxBytes falha', async () => {
    net.reply.body = 'x'.repeat(100)
    const small = fetchWith(lookupOf([PUBLIC]), { maxBytes: 10 })
    await expect(read(small('https://llm.exemplo.com/v1'))).rejects.toThrow()
  })

  it('o limite padrão é de 2 MB', async () => {
    net.reply.body = 'x'.repeat(1024 * 1024)
    await expect(read(fetchWith()('https://llm.exemplo.com/v1'))).resolves.toHaveLength(1024 * 1024)
    net.reply.body = 'x'.repeat(3 * 1024 * 1024)
    await expect(read(fetchWith()('https://llm.exemplo.com/v1'))).rejects.toThrow()
  })
})
