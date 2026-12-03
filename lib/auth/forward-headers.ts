// O que o app repassa ao Supabase em nome do navegador. Sem isto, as sessões ficariam gravadas
// com o "aparelho" do próprio servidor do app, e a pessoa não reconheceria nenhuma.
// Módulo puro: serve ao cliente do servidor e ao proxy.
import { isIP } from 'node:net'

export function sessionForwardHeaders(
  incoming: Pick<Headers, 'get'>,
  trustedIpHeader?: string,
): Record<string, string> {
  const out: Record<string, string> = {}
  const userAgent = incoming.get('user-agent')?.slice(0, 512)
  if (userAgent) out['user-agent'] = userAgent
  const name = trustedIpHeader?.trim().toLowerCase()
  const ip = name ? incoming.get(name)?.split(',')[0]?.trim() : undefined
  if (ip && isIP(ip) !== 0) out['x-forwarded-for'] = ip
  return out
}
