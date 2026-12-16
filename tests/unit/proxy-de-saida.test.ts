// Porte de tests/unit/proxy-de-saida.test.ts do Deskcomm (leitura e config do WAHA; a validação
// do endereço é do banco, pgTAP 627).
import { describe, expect, it } from 'vitest'
import {
  configComProxy,
  lerProxyGravado,
  proxyConfereNaConfig,
  proxyParaConfigDoWaha,
} from '@/lib/channels/proxy/proxy-de-saida'

const decrypt = (cipher: string) => cipher.replace('cifrado:', '')
const gravado = {
  scheme: 'http',
  servidor: 'proxy.exemplo.pt:8080',
  usuario: 'u',
  senha_cifrada: 'cifrado:s3',
}
const proxy = lerProxyGravado(gravado, decrypt)!
const config = { proxy: proxyParaConfigDoWaha(proxy), webhooks: [1] }

describe('proxy de saída', () => {
  it('abre a senha e monta o config.proxy', () => {
    expect(proxyParaConfigDoWaha(proxy)).toEqual({
      scheme: 'http',
      server: 'proxy.exemplo.pt:8080',
      username: 'u',
      password: 's3',
    })
  })

  it('sem usuário não vai credencial; nada gravado = sem proxy', () => {
    const aberto = lerProxyGravado({ scheme: 'socks5', servidor: 'p:1' }, decrypt)!
    expect(proxyParaConfigDoWaha(aberto)).toEqual({ scheme: 'socks5', server: 'p:1' })
    for (const valor of [null, undefined, {}, 'x', []]) {
      expect(lerProxyGravado(valor, decrypt)).toBeNull()
    }
  })

  it('senha que não abre lança: nunca sai sem ela nem pela VPS', () => {
    expect(() =>
      lerProxyGravado(gravado, () => {
        throw new Error('invalid_ciphertext')
      }),
    ).toThrow()
  })

  it('confere a config devolvida pelo WAHA', () => {
    expect(proxyConfereNaConfig(config, proxy)).toBe(true)
    expect(proxyConfereNaConfig({ proxy: { ...config.proxy, password: undefined } }, proxy)).toBe(
      true,
    )
    for (const troca of [{ server: 'outro:1' }, { password: 'x' }, { scheme: 'socks5' }]) {
      expect(proxyConfereNaConfig({ proxy: { ...config.proxy, ...troca } }, proxy)).toBe(false)
    }
    expect(proxyConfereNaConfig({}, proxy)).toBe(false)
    expect(proxyConfereNaConfig({}, null)).toBe(true)
    expect(proxyConfereNaConfig(config, null)).toBe(false)
  })

  it('troca só a chave proxy; sem proxy ela sai', () => {
    expect(configComProxy(config, null)).toEqual({ webhooks: [1] })
    expect(configComProxy({ webhooks: [1] }, proxy)).toEqual(config)
  })
})
