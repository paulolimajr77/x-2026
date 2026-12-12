// Botão "Testar chave" (2.6): fetch falso, sem rede e sem chave real.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiProvider } from '@/lib/ai/catalog'
import { testProviderKey } from '@/lib/ai/test-key'
import { BlockedDestinationError } from '@/lib/net/public-fetch'

const KEY = 'chave-ok-teste'
const input = (provider: AiProvider = 'openai', baseUrl: string | null = null) => ({
  provider,
  apiKey: KEY,
  baseUrl,
})
const replying = (status: number) => vi.fn(async () => new Response('{}', { status }))
const asFetch = (fake: unknown) => fake as typeof fetch

beforeEach(() => vi.stubEnv('AI_TRANSPORT', ''))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('testProviderKey: pedido de listagem', () => {
  const bearer = { authorization: `Bearer ${KEY}` }
  it.each([
    ['openai', 'https://api.openai.com/v1/models', bearer],
    [
      'anthropic',
      'https://api.anthropic.com/v1/models',
      { 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
    ],
    [
      'google',
      'https://generativelanguage.googleapis.com/v1beta/models',
      { 'x-goog-api-key': KEY },
    ],
    ['openrouter', 'https://openrouter.ai/api/v1/key', bearer],
    ['deepseek', 'https://api.deepseek.com/models', bearer],
  ] as const)('%s: GET %s com a chave só no cabeçalho', async (provider, url, headers) => {
    const fake = replying(200)
    expect(await testProviderKey(input(provider), asFetch(fake))).toBe('ok')
    expect(fake).toHaveBeenCalledTimes(1)
    const [calledUrl, init] = fake.mock.calls[0] as unknown as [string | URL, RequestInit?]
    expect(String(calledUrl)).toBe(url)
    expect(String(calledUrl)).not.toContain(KEY)
    expect(init?.method ?? 'GET').toBe('GET')
    expect(init?.body ?? null).toBeNull()
    const sent = new Headers(init?.headers)
    for (const [name, value] of Object.entries(headers)) expect(sent.get(name)).toBe(value)
  })

  it('próprio: GET <base_url>/models com Bearer', async () => {
    const fake = replying(200)
    const result = await testProviderKey(
      input('custom', 'https://llm.exemplo.com/v1'),
      asFetch(fake),
    )
    expect(result).toBe('ok')
    const [url, init] = fake.mock.calls[0] as unknown as [string | URL, RequestInit]
    expect(String(url)).toBe('https://llm.exemplo.com/v1/models')
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${KEY}`)
  })

  it('próprio sem fetch injetado sai pela saída segura: endereço interno é blocked', async () => {
    const global = vi.fn()
    vi.stubGlobal('fetch', global)
    expect(await testProviderKey(input('custom', 'https://127.0.0.1/v1'))).toBe('blocked')
    expect(global).not.toHaveBeenCalled()
  })
})

describe('testProviderKey: resultado', () => {
  it.each([
    [200, 'ok'],
    [401, 'invalid_key'],
    [403, 'invalid_key'],
    [404, 'unreachable'],
    [429, 'unreachable'],
    [500, 'unreachable'],
  ])('status %i vira %s', async (status, expected) => {
    expect(await testProviderKey(input(), asFetch(replying(status)))).toBe(expected)
  })

  it('destino recusado vira blocked', async () => {
    const fake = vi.fn(async () => {
      throw new BlockedDestinationError('llm.exemplo.com')
    })
    const result = await testProviderKey(
      input('custom', 'https://llm.exemplo.com/v1'),
      asFetch(fake),
    )
    expect(result).toBe('blocked')
  })

  it('exceção vira unreachable e a chave não aparece no retorno nem no log', async () => {
    const logs = (['log', 'info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    )
    const fake = vi.fn(async () => {
      throw new Error(`falha ao enviar Bearer ${KEY}`)
    })
    expect(await testProviderKey(input(), asFetch(fake))).toBe('unreachable')
    for (const spy of logs) expect(String(spy.mock.calls.flat())).not.toContain(KEY)
  })
})

describe('testProviderKey: AI_TRANSPORT=fake', () => {
  beforeEach(() => vi.stubEnv('AI_TRANSPORT', 'fake'))

  it.each([
    ['chave-ok-teste', 'ok'],
    ['outra-chave-teste', 'invalid_key'],
  ])('%s vira %s, sem rede', async (apiKey, expected) => {
    const fake = vi.fn()
    expect(await testProviderKey({ ...input(), apiKey }, asFetch(fake))).toBe(expected)
    expect(fake).not.toHaveBeenCalled()
  })

  it('em produção sem a liberação explícita é recusado', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('AI_ALLOW_FAKE_IN_PRODUCTION', '')
    const fake = vi.fn()
    const error: Error = await testProviderKey(input(), asFetch(fake)).then(
      (result) => new Error(`não recusou: ${result}`),
      (e: Error) => e,
    )
    expect(error.message).toContain('AI_TRANSPORT')
    expect(error.message).not.toContain(KEY)
    expect(fake).not.toHaveBeenCalled()
  })

  it('em produção com AI_ALLOW_FAKE_IN_PRODUCTION=1 vale', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('AI_ALLOW_FAKE_IN_PRODUCTION', '1')
    expect(await testProviderKey(input(), asFetch(vi.fn()))).toBe('ok')
  })

  it('400 só conta como chave recusada no Google', async () => {
    vi.stubEnv('AI_TRANSPORT', '')
    const bad = vi.fn(async () => new Response(null, { status: 400 })) as unknown as typeof fetch
    const input = { apiKey: 'chave-de-teste', baseUrl: null }
    expect(await testProviderKey({ ...input, provider: 'google' }, bad)).toBe('invalid_key')
    expect(await testProviderKey({ ...input, provider: 'openai' }, bad)).toBe('unreachable')
  })
})
