// A prova de que o tráfego sai pelo proxy (porte de lib/channels/saida-pelo-proxy.ts do Deskcomm):
// o mesmo eco de IP é chamado direto e pelo proxy, e o que prova a saída é a diferença. Sem a
// chamada direta não se afirma nada. A cidade só aparece se PROXY_ECHO_URL apontar para um eco
// que a devolva; o padrão devolve só o IP. O resultado não é gravado: vale o clique.
import type { LookupAddress } from 'node:dns'
import { lookup as dnsLookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP, type LookupFunction } from 'node:net'
import type { ProxyDeSaida } from '@/lib/channels/proxy/proxy-de-saida'
import { isPublicAddress } from '@/lib/net/public-fetch'

/**
 * Eco de IP padrão. `http://` de propósito: o teste mede ROTA e IP de saída,
 * não transporta segredo nenhum, e o caminho http é o único que o cliente de
 * proxy abaixo cobre sem inventar um túnel TLS que ninguém exercita.
 *
 * O ipify não pede chave, não restringe uso comercial e devolve `{ "ip": ... }`
 * — só o IP, então a cidade fica `null` ("não identificada"). Quem quer a
 * cidade aponta `PROXY_ECHO_URL` para um eco que a devolva.
 */
export const ECHO_PADRAO = 'http://api.ipify.org/?format=json'

/** Teto de relógio de cada chamada do teste. Um proxy pendurado não segura a tela. */
export const TETO_DE_SAIDA_MS = 10_000

const CORPO_MAXIMO = 64 * 1024
const TEXTO_MAXIMO = 200

/** O que um eco de IP devolve. Cidade/UF/país podem faltar — e aí ficam `null`. */
export interface SaidaObservada {
  ip: string
  cidade: string | null
  uf: string | null
  pais: string | null
}

export interface RespostaDoEco {
  status: number
  corpo: string
}

/**
 * A porta do transporte: quem faz a chamada é injetável para o teste não sair à rede.
 * `enderecosDoProxy` são os endereços que a conferência de destino aprovou; a
 * conexão com o proxy usa esses, e não uma nova resolução do nome.
 */
export type TransporteDeSaida = (
  url: string,
  proxy: ProxyDeSaida | null,
  enderecosDoProxy?: LookupAddress[] | null,
) => Promise<RespostaDoEco>

export type MotivoDaSaida =
  | 'sem_proxy'
  | 'esquema_nao_testavel'
  | 'identidade_indisponivel'
  | 'proxy_indisponivel'
  | 'proxy_recusou'
  | 'resposta_invalida'
  | 'nao_passou_pelo_proxy'
  | 'destino_recusado'

export type ResultadoDaSaida =
  | {
      ok: true
      ip: string
      ipDireto: string
      cidade: string | null
      uf: string | null
      pais: string | null
    }
  | { ok: false; motivo: MotivoDaSaida; ipDireto: string | null; ipObservado: string | null }

/** Erro de transporte que já sabe a que motivo pertence — não se adivinha depois. */
export class ErroDeTransporte extends Error {
  constructor(readonly motivo: MotivoDaSaida) {
    super(`transporte_de_saida:${motivo}`)
    this.name = 'ErroDeTransporte'
  }
}

function texto(valor: unknown): string | null {
  if (typeof valor !== 'string') return null
  const limpo = valor.trim()
  return limpo && limpo.length <= TEXTO_MAXIMO ? limpo : null
}

function ipValido(valor: unknown): string | null {
  if (typeof valor !== 'string') return null
  const limpo = valor.trim()
  return isIP(limpo) ? limpo : null
}

/**
 * Lê o corpo de um eco de IP. Aceita as formas reais dos serviços gratuitos
 * (`{ ip | query | ip_address, city, regionName | region, country }`), um IP
 * cru em texto, e recusa o resto — inclusive o `{ status: "fail" }` do ip-api,
 * que vem com HTTP 200 e NÃO é uma medição.
 */
export function extrairSaidaDoCorpo(corpo: string): SaidaObservada | null {
  const bruto = typeof corpo === 'string' ? corpo.trim().slice(0, 4096) : ''
  if (!bruto) return null
  if (bruto.startsWith('{')) {
    let json: unknown
    try {
      json = JSON.parse(bruto)
    } catch {
      return null
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) return null
    const obj = json as Record<string, unknown>
    if (obj.status === 'fail' || obj.success === false) return null
    const ip = ipValido(obj.ip) ?? ipValido(obj.query) ?? ipValido(obj.ip_address)
    if (!ip) return null
    return {
      ip,
      cidade: texto(obj.city) ?? texto(obj.cidade),
      uf: texto(obj.regionName) ?? texto(obj.region) ?? texto(obj.state) ?? texto(obj.uf),
      pais: texto(obj.country) ?? texto(obj.country_name) ?? texto(obj.pais),
    }
  }
  const ip = ipValido(bruto)
  return ip ? { ip, cidade: null, uf: null, pais: null } : null
}

/** O eco desta instalação: `PROXY_ECHO_URL` quando declarado, senão o padrão. */
export function urlDoEco(): string {
  const daInstalacao = process.env.PROXY_ECHO_URL?.trim()
  return daInstalacao || ECHO_PADRAO
}

async function medir(
  transporte: TransporteDeSaida,
  url: string,
  proxy: ProxyDeSaida | null,
  enderecosDoProxy: LookupAddress[] | null,
): Promise<{ ok: true; saida: SaidaObservada } | { ok: false; motivo: MotivoDaSaida }> {
  let resposta: RespostaDoEco
  try {
    resposta = await transporte(url, proxy, enderecosDoProxy)
  } catch (erro) {
    if (erro instanceof ErroDeTransporte) return { ok: false, motivo: erro.motivo }
    return { ok: false, motivo: proxy ? 'proxy_indisponivel' : 'identidade_indisponivel' }
  }
  if (resposta.status === 407) return { ok: false, motivo: 'proxy_recusou' }
  if (resposta.status < 200 || resposta.status >= 300) {
    return { ok: false, motivo: proxy ? 'proxy_indisponivel' : 'identidade_indisponivel' }
  }
  const saida = extrairSaidaDoCorpo(resposta.corpo)
  if (!saida) return { ok: false, motivo: proxy ? 'resposta_invalida' : 'identidade_indisponivel' }
  return { ok: true, saida }
}

/**
 * A VERIFICAÇÃO da F3. `null` de proxy não é erro de quem chamou: é a resposta
 * honesta de que não há o que provar (a conexão sai pelo IP da instalação, como
 * sempre saiu).
 */
export async function verificarSaidaPeloProxy(
  proxy: ProxyDeSaida | null,
  transporte: TransporteDeSaida = transporteHttp,
  url: string = urlDoEco(),
  enderecosDoProxy: LookupAddress[] | null = null,
): Promise<ResultadoDaSaida> {
  if (!proxy) return { ok: false, motivo: 'sem_proxy', ipDireto: null, ipObservado: null }
  if (proxy.scheme === 'socks5') {
    // O WAHA fala socks5, mas o teste fala http(s): não se inventa um cliente
    // SOCKS aqui só para dizer "passou" sem ter medido.
    return { ok: false, motivo: 'esquema_nao_testavel', ipDireto: null, ipObservado: null }
  }

  const direta = await medir(transporte, url, null, null)
  if (!direta.ok) {
    return { ok: false, motivo: 'identidade_indisponivel', ipDireto: null, ipObservado: null }
  }

  const peloProxy = await medir(transporte, url, proxy, enderecosDoProxy)
  if (!peloProxy.ok) {
    return { ok: false, motivo: peloProxy.motivo, ipDireto: direta.saida.ip, ipObservado: null }
  }

  if (peloProxy.saida.ip === direta.saida.ip) {
    return {
      ok: false,
      motivo: 'nao_passou_pelo_proxy',
      ipDireto: direta.saida.ip,
      ipObservado: peloProxy.saida.ip,
    }
  }

  return {
    ok: true,
    ip: peloProxy.saida.ip,
    ipDireto: direta.saida.ip,
    cidade: peloProxy.saida.cidade,
    uf: peloProxy.saida.uf,
    pais: peloProxy.saida.pais,
  }
}

function hostEPorta(servidor: string): { host: string; porta: number } | null {
  const corte = servidor.lastIndexOf(':')
  if (corte <= 0) return null
  const host = servidor.slice(0, corte).replace(/^\[|\]$/g, '')
  const porta = Number(servidor.slice(corte + 1))
  if (!host || !Number.isInteger(porta) || porta < 1 || porta > 65535) return null
  return { host, porta }
}

/** Lookup preso aos endereços já conferidos: não há segunda resolução ao conectar. */
const lookupFixo =
  (addresses: LookupAddress[]): LookupFunction =>
  (_host, options, callback) => {
    if (options.all) callback(null, addresses)
    else callback(null, addresses[0].address, addresses[0].family)
  }

/** Os endereços do host do proxy, só se TODOS forem públicos; null = recusado ou não resolve. */
export async function destinoConferidoDoProxy(
  proxy: ProxyDeSaida,
  resolve: (host: string, options: { all: true }) => Promise<LookupAddress[]> = dnsLookup,
): Promise<LookupAddress[] | null> {
  const host = hostEPorta(proxy.servidor)?.host
  if (!host) return null
  const addresses = await resolve(host, { all: true }).catch(() => [])
  return addresses.length && addresses.every((a) => isPublicAddress(a.address)) ? addresses : null
}

function cabecalhoDoProxy(proxy: ProxyDeSaida): Record<string, string> {
  if (!proxy.usuario) return {}
  const credencial = Buffer.from(`${proxy.usuario}:${proxy.senha ?? ''}`).toString('base64')
  return { 'Proxy-Authorization': `Basic ${credencial}` }
}

/**
 * O transporte de verdade: `GET` no eco, por um proxy http(s) quando há um.
 *
 * Com proxy, o pedido vai no formato absoluto (`GET http://... HTTP/1.1`) para
 * o host do proxy — é o que a RFC 7230 chama de absolute-form e é a única forma
 * de um proxy http encaminhar sem túnel. Sem proxy, é um GET normal.
 *
 * O caso real descrito (o que os testes NÃO fazem, por não sair à rede): um
 * proxy http público em `203.0.113.9:3128` recebe o pedido absoluto, resolve
 * o host do eco e devolve `{"ip":"203.0.113.9"}`; um proxy que não
 * encaminha responde 407/403 aqui e vira `proxy_recusou`/`proxy_indisponivel`.
 */
export const transporteHttp: TransporteDeSaida = (url, proxy, enderecosDoProxy) =>
  new Promise((resolve, reject) => {
    let alvo: URL
    try {
      alvo = new URL(url)
    } catch {
      reject(new ErroDeTransporte('identidade_indisponivel'))
      return
    }
    if (alvo.protocol !== 'http:') {
      // Ver o comentário do ECHO_PADRAO: o teste cobre http, e só.
      reject(new ErroDeTransporte('esquema_nao_testavel'))
      return
    }

    const alvoDoProxy = proxy ? hostEPorta(proxy.servidor) : null
    if (proxy && !alvoDoProxy) {
      reject(new ErroDeTransporte('proxy_indisponivel'))
      return
    }
    // Sem endereços conferidos não se conecta ao proxy: o socket só pode ir
    // ao que a conferência de destino aprovou (`destinoConferidoDoProxy`).
    if (proxy && !enderecosDoProxy?.length) {
      reject(new ErroDeTransporte('destino_recusado'))
      return
    }

    const opcoes =
      proxy && alvoDoProxy
        ? {
            host: alvoDoProxy.host,
            port: alvoDoProxy.porta,
            method: 'GET',
            path: alvo.href,
            headers: { Host: alvo.host, ...cabecalhoDoProxy(proxy) },
            lookup: lookupFixo(enderecosDoProxy ?? []),
            // O TLS confere o certificado do PROXY: sem isto, o nome viria do Host do eco.
            ...(proxy.scheme === 'https' && isIP(alvoDoProxy.host) === 0
              ? { servername: alvoDoProxy.host }
              : {}),
          }
        : {
            host: alvo.hostname,
            port: alvo.port ? Number(alvo.port) : 80,
            method: 'GET',
            path: `${alvo.pathname}${alvo.search}`,
            headers: { Host: alvo.host },
          }

    const disparar = proxy?.scheme === 'https' ? httpsRequest : httpRequest
    const req = disparar(
      { ...opcoes, agent: false, signal: AbortSignal.timeout(TETO_DE_SAIDA_MS) },
      (res) => {
        const partes: Buffer[] = []
        let tamanho = 0
        res.on('data', (pedaco: Buffer) => {
          if (tamanho >= CORPO_MAXIMO) return
          tamanho += pedaco.length
          partes.push(pedaco)
        })
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, corpo: Buffer.concat(partes).toString('utf8') })
        })
        res.on('error', () =>
          reject(new ErroDeTransporte(proxy ? 'proxy_indisponivel' : 'identidade_indisponivel')),
        )
      },
    )
    req.on('error', (erro) => {
      reject(
        erro instanceof ErroDeTransporte
          ? erro
          : new ErroDeTransporte(proxy ? 'proxy_indisponivel' : 'identidade_indisponivel'),
      )
    })
    req.end()
  })
