// Endereço de um provedor "próprio compatível com OpenAI": só a forma. Para onde o nome resolve
// quem confere é lib/net/public-fetch.ts, na hora do pedido. Mesma regra de app.is_ai_base_url.
import { isIP } from 'node:net'

type AiBaseUrl =
  | { ok: true; url: string }
  | { ok: false; reason: 'scheme' | 'credentials' | 'query' | 'host' | 'port' }

const MAX_LENGTH = 300
const INTERNAL_SUFFIX = /\.(localhost|local|internal)$/

export function parseAiBaseUrl(raw: string): AiBaseUrl {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, reason: raw.startsWith('https://') ? 'host' : 'scheme' }
  }
  if (url.protocol !== 'https:') return { ok: false, reason: 'scheme' }
  // '@', '?' e '#' recusados em qualquer lugar, como no banco.
  if (url.username || url.password || raw.includes('@')) return { ok: false, reason: 'credentials' }
  if (/[?#]/.test(raw)) return { ok: false, reason: 'query' }
  if (url.port) return { ok: false, reason: 'port' }
  // 'app.exemplo.com.' é o mesmo host que 'app.exemplo.com'.
  const host = url.hostname.replace(/\.+$/, '')
  if (!/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(host) || isIP(host) || INTERNAL_SUFFIX.test(host)) {
    return { ok: false, reason: 'host' }
  }
  const clean = `https://${host}${url.pathname}`.replace(/\/+$/, '')
  return clean.length > MAX_LENGTH ? { ok: false, reason: 'host' } : { ok: true, url: clean }
}
