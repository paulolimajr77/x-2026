// SÓ SERVIDOR. Botão "Testar chave": pede a listagem de modelos (não gasta tokens), com a chave só
// em cabeçalho. Nada do que sai daqui (retorno, erro) contém a chave.
import 'server-only'
import { BlockedDestinationError, createPublicFetch } from '@/lib/net/public-fetch'
import { parseAiBaseUrl } from './base-url'
import type { AiProvider } from './catalog'
import { parseModelList } from './model-list'

type KeyTestStatus = 'ok' | 'invalid_key' | 'unreachable' | 'blocked'
type KeyTestResult = { status: KeyTestStatus; models: string[] }

const TIMEOUT_MS = 15_000
const MAX_PAGES = 10
const FAKE_MODELS = ['modelo-a', 'modelo-b', 'text-embedding-teste', 'whisper-teste']
const LIST_URL: Record<Exclude<AiProvider, 'custom'>, string> = {
  openai: 'https://api.openai.com/v1/models',
  anthropic: 'https://api.anthropic.com/v1/models',
  google: 'https://generativelanguage.googleapis.com/v1beta/models',
  openrouter: 'https://openrouter.ai/api/v1/models',
  deepseek: 'https://api.deepseek.com/models',
}
// A lista de modelos do OpenRouter é pública e não provaria nada: a chave se confere aqui.
const OPENROUTER_KEY_URL = 'https://openrouter.ai/api/v1/key'

function authHeaders(provider: AiProvider, apiKey: string): Record<string, string> {
  if (provider === 'anthropic') return { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
  if (provider === 'google') return { 'x-goog-api-key': apiKey }
  return { authorization: `Bearer ${apiKey}` }
}

function pageUrl(provider: AiProvider, url: string, next: string | null): string {
  const after = next === null ? null : encodeURIComponent(next)
  if (provider === 'anthropic') return `${url}?limit=1000${after ? `&after_id=${after}` : ''}`
  if (provider === 'google') return `${url}?pageSize=1000${after ? `&pageToken=${after}` : ''}`
  return url
}

// O endereço da própria instalação nunca é um provedor.
export function ownHosts(): string[] {
  return [process.env.SITE_URL, process.env.NEXT_PUBLIC_SUPABASE_URL].flatMap((value) =>
    value && URL.canParse(value) ? [new URL(value).hostname] : [],
  )
}

export async function testProviderKey(
  input: { provider: AiProvider; apiKey: string; baseUrl: string | null },
  fetchImpl?: typeof fetch,
): Promise<KeyTestResult> {
  const { provider, apiKey, baseUrl } = input
  const failed = (status: KeyTestStatus): KeyTestResult => ({ status, models: [] })
  if (process.env.AI_TRANSPORT === 'fake') {
    // Só para testes. Em produção só com a flag explícita (molde do EMAIL_TRANSPORT).
    if (process.env.NODE_ENV === 'production' && process.env.AI_ALLOW_FAKE_IN_PRODUCTION !== '1') {
      throw new Error('AI_TRANSPORT=fake não é permitido em produção')
    }
    if (!apiKey.startsWith('chave-ok')) return failed('invalid_key')
    return { status: 'ok', models: [...FAKE_MODELS] }
  }

  let url: string
  let doFetch = fetchImpl ?? fetch
  if (provider === 'custom') {
    const parsed = parseAiBaseUrl(baseUrl ?? '')
    if (!parsed.ok) return failed('blocked')
    url = `${parsed.url}/models`
    doFetch = fetchImpl ?? createPublicFetch({ blockedHosts: ownHosts() })
  } else {
    url = LIST_URL[provider]
  }

  const get = (target: string) =>
    doFetch(target, {
      headers: authHeaders(provider, apiKey),
      // 'x-api-key' e afins seguiriam um redirecionamento para outro host.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  // O Google responde 400 (API_KEY_INVALID) à chave errada; a listagem não tem outro parâmetro.
  const refused = [401, 403, ...(provider === 'google' ? [400] : [])]
  const refusal = (res: Response) =>
    failed(refused.includes(res.status) ? 'invalid_key' : 'unreachable')

  try {
    if (provider === 'openrouter') {
      const check = await get(OPENROUTER_KEY_URL)
      if (check.status !== 200) return refusal(check)
    }
    const models = new Set<string>()
    let next: string | null = null
    for (let page = 0; page < MAX_PAGES; page++) {
      const res: Response = await get(pageUrl(provider, url, next))
      if (res.status !== 200) return refusal(res)
      const list = parseModelList(provider, await res.json())
      for (const model of list.models) models.add(model)
      next = list.next
      if (next === null) break
    }
    return { status: 'ok', models: [...models].sort() }
  } catch (error) {
    return failed(error instanceof BlockedDestinationError ? 'blocked' : 'unreachable')
  }
}
