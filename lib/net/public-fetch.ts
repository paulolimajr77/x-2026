// SÓ SERVIDOR. `fetch` para endereço que veio de fora (provedor de IA próprio): só https, só
// destino público, sem redirecionamento, com prazo e teto de tamanho. O endereço é conferido
// DENTRO do `lookup` da própria conexão: não há segunda resolução entre conferir e conectar.
import 'server-only'
import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'

type LookupFn = (
  hostname: string,
  options: { all: true },
  callback: (error: Error | null, addresses: LookupAddress[]) => void,
) => void

const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024

export class BlockedDestinationError extends Error {
  constructor(host: string) {
    super(`destino recusado: ${host}`)
    this.name = 'BlockedDestinationError'
  }
}

const reservedV4 = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  reservedV4.addSubnet(network, prefix, 'ipv4')
}

// Em IPv6 vale o contrário: só o unicast global (2000::/3), menos Teredo, documentação e 6to4.
// Fica de fora, portanto, tudo que embute um IPv4 (::ffff:, 64:ff9b::).
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
const reservedV6 = new BlockList()
reservedV6.addSubnet('2001::', 32, 'ipv6')
reservedV6.addSubnet('2001:db8::', 32, 'ipv6')
reservedV6.addSubnet('2002::', 16, 'ipv6')

export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip)
  if (family === 4) return !reservedV4.check(ip, 'ipv4')
  if (family === 6) return globalV6.check(ip, 'ipv6') && !reservedV6.check(ip, 'ipv6')
  return false
}

const bareHost = (host: string) =>
  host
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')

function guardedLookup(host: string, resolve: LookupFn): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { all: true }, (error, addresses) => {
      if (error) return callback(error, [])
      if (!addresses.length || !addresses.every((a) => isPublicAddress(a.address))) {
        return callback(new BlockedDestinationError(host), [])
      }
      if (options.all) return callback(null, addresses)
      callback(null, addresses[0].address, addresses[0].family)
    })
  }
}

export function createPublicFetch(
  opts: {
    lookup?: LookupFn
    blockedHosts?: string[]
    timeoutMs?: number
    maxBytes?: number
  } = {},
): typeof fetch {
  const {
    lookup = dnsLookup as LookupFn,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
  } = opts
  const blocked = new Set((opts.blockedHosts ?? []).map(bareHost))

  return async (input, init) => {
    let request: Request
    try {
      request = new Request(input, init)
    } catch {
      // A mensagem do Node repete o valor do cabeçalho recusado, que pode ser a chave.
      throw new TypeError('pedido inválido')
    }
    const url = new URL(request.url)
    const host = bareHost(url.hostname)
    if (
      url.protocol !== 'https:' ||
      blocked.has(host) ||
      (isIP(host) && !isPublicAddress(host)) // IP literal não passa pelo lookup
    ) {
      throw new BlockedDestinationError(host)
    }
    const body = request.body ? Buffer.from(await request.arrayBuffer()) : undefined

    // shortcut: a resposta é lida inteira na memória; streaming quando o callModel (2.7) precisar.
    return new Promise<Response>((resolve, reject) => {
      const req = httpsRequest(url, {
        method: request.method,
        headers: { ...Object.fromEntries(request.headers), 'accept-encoding': 'identity' },
        // Sem reaproveitar conexão: a do agente global não passaria pela conferência.
        agent: false,
        lookup: guardedLookup(host, lookup),
        signal: init?.signal ?? undefined,
      })
      const fail = (error: Error) => {
        clearTimeout(timer)
        reject(error)
        req.destroy()
      }
      const timer = setTimeout(() => fail(new Error(`tempo esgotado: ${host}`)), timeoutMs)

      req.on('error', fail)
      req.on('response', (res) => {
        const status = res.statusCode ?? 0
        res.on('error', fail)
        if (status >= 300 && status < 400) {
          return fail(new Error(`redirecionamento recusado: ${host}`))
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > maxBytes) return fail(new Error(`resposta grande demais: ${host}`))
          chunks.push(Buffer.from(chunk))
        })
        res.on('end', () => {
          clearTimeout(timer)
          try {
            const headers = new Headers()
            for (let i = 0; i < res.rawHeaders.length; i += 2) {
              headers.append(res.rawHeaders[i], res.rawHeaders[i + 1])
            }
            const empty = status === 204 || status === 205
            resolve(new Response(empty ? null : Buffer.concat(chunks), { status, headers }))
          } catch {
            reject(new Error(`resposta inválida: ${host}`))
          }
        })
      })
      req.end(body)
    })
  }
}
