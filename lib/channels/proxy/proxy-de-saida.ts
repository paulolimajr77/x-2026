// Proxy de saída do número: o que vai para `config.proxy` do WAHA. Porte de
// lib/channels/proxy/proxy-de-saida.ts do Deskcomm. Aqui quem grava é só a plataforma (o banco
// confere o endereço, e o do número já vence o padrão do servidor em channel_runtime_list); sem
// proxy gravado, o número sai pela VPS.

export type ProxyDeSaida = {
  scheme: string
  /** host:porta */
  servidor: string
  usuario: string | null
  /** Em claro, só em memória. */
  senha: string | null
}

/** O jsonb do banco, com a senha aberta por quem chama. null = sem proxy. */
export function lerProxyGravado(
  valor: unknown,
  decrypt: (ciphertext: string) => string,
): ProxyDeSaida | null {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return null
  const bruto = valor as Record<string, unknown>
  if (typeof bruto.servidor !== 'string') return null
  const usuario = typeof bruto.usuario === 'string' ? bruto.usuario : null
  return {
    scheme: typeof bruto.scheme === 'string' ? bruto.scheme : 'http',
    servidor: bruto.servidor,
    usuario,
    // Senha que não abre lança: sair sem ela (ou pela VPS) esconderia o defeito.
    senha: usuario && typeof bruto.senha_cifrada === 'string' ? decrypt(bruto.senha_cifrada) : null,
  }
}

export function proxyParaConfigDoWaha(proxy: ProxyDeSaida) {
  return {
    scheme: proxy.scheme,
    server: proxy.servidor,
    ...(proxy.usuario ? { username: proxy.usuario, password: proxy.senha ?? '' } : {}),
  }
}

/**
 * A config da sessão já tem este proxy? A senha só entra na conta quando o WAHA a devolve (o
 * noweb devolve).
 */
export function proxyConfereNaConfig(
  config: Record<string, unknown>,
  proxy: ProxyDeSaida | null,
): boolean {
  const atual = config.proxy as Record<string, unknown> | null | undefined
  if (!proxy) return !atual
  if (!atual || typeof atual.server !== 'string') return false
  return (
    String(atual.scheme ?? 'http').toLowerCase() === proxy.scheme &&
    atual.server === proxy.servidor &&
    String(atual.username ?? '') === (proxy.usuario ?? '') &&
    (typeof atual.password !== 'string' || !proxy.usuario || atual.password === (proxy.senha ?? ''))
  )
}

/** A config inteira volta no PUT: só a chave `proxy` muda (sem proxy, ela sai). */
export function configComProxy(
  config: Record<string, unknown>,
  proxy: ProxyDeSaida | null,
): Record<string, unknown> {
  const resto = { ...config }
  delete resto.proxy
  return proxy ? { ...resto, proxy: proxyParaConfigDoWaha(proxy) } : resto
}
