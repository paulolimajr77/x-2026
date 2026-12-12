// SÓ SERVIDOR. Botão "Testar chave": pede uma listagem (não gasta tokens), com a chave só em
// cabeçalho. Nada do que sai daqui (retorno, erro) contém a chave.
import 'server-only'
import { BlockedDestinationError, createPublicFetch } from '@/lib/net/public-fetch'
import { parseAiBaseUrl } from './base-url'
import type { AiProvider } from './catalog'

type KeyTestResult = 'ok' | 'invalid_key' | 'unreachable' | 'blocked'

const TIMEOUT_MS = 15_000
const LIST_URL: Record<Exclude<AiProvider, 'custom'>, string> = {
  openai: 'https://api.openai.com/v1/models',
  anthropic: 'https://api.anthropic.com/v1/models',
  google: 'https://generativelanguage.googleapis.com/v1beta/models',
  // A lista de modelos do OpenRouter é pública e não provaria nada.
  openrouter: 'https://openrouter.ai/api/v1/key',
  deepseek: 'https://api.deepseek.com/models',
}

function authHeaders(provider: AiProvider, apiKey: string): Record<string, string> {
  if (provider === 'anthropic') return { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
  if (provider === 'google') return { 'x-goog-api-key': apiKey }
  return { authorization: `Bearer ${apiKey}` }
}

// O endereço da própria instalação nunca é um provedor.
function ownHosts(): string[] {
  return [process.env.SITE_URL, process.env.NEXT_PUBLIC_SUPABASE_URL].flatMap((value) =>
    value && URL.canParse(value) ? [new URL(value).hostname] : [],
  )
}

export async function testProviderKey(
  input: { provider: AiProvider; apiKey: string; baseUrl: string | null },
  fetchImpl?: typeof fetch,
): Promise<KeyTestResult> {
  const { provider, apiKey, baseUrl } = input
  if (process.env.AI_TRANSPORT === 'fake') {
    // Só para testes. Em produção só com a flag explícita (molde do EMAIL_TRANSPORT).
    if (process.env.NODE_ENV === 'production' && process.env.AI_ALLOW_FAKE_IN_PRODUCTION !== '1') {
      throw new Error('AI_TRANSPORT=fake não é permitido em produção')
    }
    return apiKey.startsWith('chave-ok') ? 'ok' : 'invalid_key'
  }

  let url: string
  let doFetch = fetchImpl ?? fetch
  if (provider === 'custom') {
    const parsed = parseAiBaseUrl(baseUrl ?? '')
    if (!parsed.ok) return 'blocked'
    url = `${parsed.url}/models`
    doFetch = fetchImpl ?? createPublicFetch({ blockedHosts: ownHosts() })
  } else {
    url = LIST_URL[provider]
  }

  try {
    const res = await doFetch(url, {
      headers: authHeaders(provider, apiKey),
      // 'x-api-key' e afins seguiriam um redirecionamento para outro host.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (res.status === 200) return 'ok'
    // O Google responde 400 (API_KEY_INVALID) à chave errada; a listagem não tem outro parâmetro.
    const refused = [401, 403, ...(provider === 'google' ? [400] : [])]
    return refused.includes(res.status) ? 'invalid_key' : 'unreachable'
  } catch (error) {
    return error instanceof BlockedDestinationError ? 'blocked' : 'unreachable'
  }
}
