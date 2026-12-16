// A prova da saída (porte de lib/channels/saida-pelo-proxy.test.ts do Deskcomm). Sem rede externa.
import { createServer } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import type { ProxyDeSaida } from '@/lib/channels/proxy/proxy-de-saida'
import {
  destinoConferidoDoProxy,
  extrairSaidaDoCorpo,
  transporteHttp,
  verificarSaidaPeloProxy,
  type RespostaDoEco,
  type TransporteDeSaida,
} from '@/lib/channels/proxy/saida-pelo-proxy'

vi.mock('server-only', () => ({}))

const proxy: ProxyDeSaida = {
  scheme: 'http',
  servidor: '203.0.113.9:3128',
  usuario: null,
  senha: null,
}
const eco = (corpo: unknown, status = 200): RespostaDoEco => ({
  status,
  corpo: JSON.stringify(corpo),
})
const via =
  (direta: RespostaDoEco, peloProxy: RespostaDoEco): TransporteDeSaida =>
  async (_url, p) =>
    p ? peloProxy : direta

describe('verificar a saída pelo proxy', () => {
  it('passa com o IP e a cidade observados', async () => {
    const t = via(eco({ ip: '198.51.100.7' }), eco({ query: '203.0.113.9', city: 'Curitiba' }))
    expect(await verificarSaidaPeloProxy(proxy, t)).toMatchObject({
      ok: true,
      ip: '203.0.113.9',
      ipDireto: '198.51.100.7',
      cidade: 'Curitiba',
    })
  })
  it('mesmo IP: não passou pelo proxy', async () => {
    const same = eco({ ip: '198.51.100.7' })
    expect(await verificarSaidaPeloProxy(proxy, via(same, same))).toMatchObject({
      ok: false,
      motivo: 'nao_passou_pelo_proxy',
    })
  })
  it('407, socks5, sem proxy e corpo ruim', async () => {
    const direct = eco({ ip: '198.51.100.7' })
    expect(await verificarSaidaPeloProxy(proxy, via(direct, eco({}, 407)))).toMatchObject({
      motivo: 'proxy_recusou',
    })
    expect(await verificarSaidaPeloProxy(proxy, via(direct, eco({})))).toMatchObject({
      motivo: 'resposta_invalida',
    })
    expect(await verificarSaidaPeloProxy({ ...proxy, scheme: 'socks5' })).toMatchObject({
      motivo: 'esquema_nao_testavel',
    })
    expect(await verificarSaidaPeloProxy(null)).toMatchObject({ motivo: 'sem_proxy' })
    expect(extrairSaidaDoCorpo('{"status":"fail","query":"1.1.1.1"}')).toBeNull()
  })
  it('só destino público', async () => {
    for (const host of ['127.0.0.1:80', '10.0.0.5:3128', '169.254.169.254:80']) {
      expect(await destinoConferidoDoProxy({ ...proxy, servidor: host })).toBeNull()
    }
    const mixed = async () => [
      { address: '8.8.8.8', family: 4 },
      { address: '192.168.0.1', family: 4 },
    ]
    expect(await destinoConferidoDoProxy({ ...proxy, servidor: 'x.test:1' }, mixed)).toBeNull()
    const open = async () => [{ address: '8.8.8.8', family: 4 }]
    expect(await destinoConferidoDoProxy({ ...proxy, servidor: 'x.test:1' }, open)).toEqual([
      { address: '8.8.8.8', family: 4 },
    ])
  })
  it('o transporte manda a credencial ao proxy, no formato absoluto', async () => {
    const seen: (string | undefined)[] = []
    const server = createServer((req, res) => {
      seen.push(req.url, req.headers['proxy-authorization'])
      res.end('{"ip":"203.0.113.9"}')
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const { port } = server.address() as { port: number }
    const answer = await transporteHttp(
      'http://eco.test/ip',
      { scheme: 'http', servidor: `proxy.test:${port}`, usuario: 'u', senha: 's' },
      [{ address: '127.0.0.1', family: 4 }],
    )
    server.close()
    expect(answer.status).toBe(200)
    expect(seen).toEqual(['http://eco.test/ip', `Basic ${Buffer.from('u:s').toString('base64')}`])
  })
})
