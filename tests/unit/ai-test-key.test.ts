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
      'https://api.anthropic.com/v1/models?limit=1000',
      { 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
    ],
    [
      'google',
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
      { 'x-goog-api-key': KEY },
    ],
    ['openrouter', 'https://openrouter.ai/api/v1/key', bearer],
    ['deepseek', 'https://api.deepseek.com/models', bearer],
  ] as const)('%s: GET %s com a chave só no cabeçalho', async (provider, url, headers) => {
    const fake = replying(200)
    expect(await testProviderKey(input(provider), asFetch(fake))).toMatchObject({ status: 'ok' })
    expect(fake).toHaveBeenCalledTimes(provider === 'openrouter' ? 2 : 1)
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
    expect(result).toMatchObject({ status: 'ok' })
    const [url, init] = fake.mock.calls[0] as unknown as [string | URL, RequestInit]
    expect(String(url)).toBe('https://llm.exemplo.com/v1/models')
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${KEY}`)
  })

  it('próprio sem fetch injetado sai pela saída segura: endereço interno é blocked', async () => {
    const global = vi.fn()
    vi.stubGlobal('fetch', global)
    expect(await testProviderKey(input('custom', 'https://127.0.0.1/v1'))).toEqual({
      status: 'blocked',
      models: [],
    })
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
    expect(await testProviderKey(input(), asFetch(replying(status)))).toEqual({
      status: expected,
      models: [],
    })
  })

  it('destino recusado vira blocked', async () => {
    const fake = vi.fn(async () => {
      throw new BlockedDestinationError('llm.exemplo.com')
    })
    const result = await testProviderKey(
      input('custom', 'https://llm.exemplo.com/v1'),
      asFetch(fake),
    )
    expect(result).toEqual({ status: 'blocked', models: [] })
  })

  it('exceção vira unreachable e a chave não aparece no retorno nem no log', async () => {
    const logs = (['log', 'info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    )
    const fake = vi.fn(async () => {
      throw new Error(`falha ao enviar Bearer ${KEY}`)
    })
    expect(await testProviderKey(input(), asFetch(fake))).toEqual({
      status: 'unreachable',
      models: [],
    })
    for (const spy of logs) expect(String(spy.mock.calls.flat())).not.toContain(KEY)
  })
})

describe('testProviderKey: modelos e páginas', () => {
  const pages = (...bodies: unknown[]) => {
    let call = 0
    return vi.fn(async () => Response.json(bodies[Math.min(call++, bodies.length - 1)]))
  }
  const urls = (fake: ReturnType<typeof pages>) =>
    (fake.mock.calls as unknown as [string | URL][]).map(([url]) => String(url))
  const list = (...ids: string[]) => ({ data: ids.map((id) => ({ id })) })

  it('devolve os modelos da listagem', async () => {
    expect(await testProviderKey(input(), asFetch(pages(list('b', 'a'))))).toEqual({
      status: 'ok',
      models: ['a', 'b'],
    })
  })

  it('anthropic segue com after_id até has_more falso', async () => {
    const fake = pages(
      { ...list('a'), has_more: true, last_id: 'a' },
      { ...list('b'), has_more: false, last_id: 'b' },
    )
    const result = await testProviderKey(input('anthropic'), asFetch(fake))
    expect([...result.models].sort()).toEqual(['a', 'b'])
    expect(urls(fake)).toEqual([
      'https://api.anthropic.com/v1/models?limit=1000',
      'https://api.anthropic.com/v1/models?limit=1000&after_id=a',
    ])
  })

  it('google segue com pageToken', async () => {
    const fake = pages(
      { models: [{ name: 'models/a' }], nextPageToken: 'p2' },
      { models: [{ name: 'models/b' }] },
    )
    const result = await testProviderKey(input('google'), asFetch(fake))
    expect([...result.models].sort()).toEqual(['a', 'b'])
    expect(urls(fake)[1]).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&pageToken=p2',
    )
  })

  it('para em 10 páginas', async () => {
    const fake = pages({ ...list('a'), has_more: true, last_id: 'a' })
    await testProviderKey(input('anthropic'), asFetch(fake))
    expect(fake).toHaveBeenCalledTimes(10)
  })

  it('openrouter confere a chave em /key e lê /models', async () => {
    const fake = pages({}, list('a/b'))
    expect(await testProviderKey(input('openrouter'), asFetch(fake))).toEqual({
      status: 'ok',
      models: ['a/b'],
    })
    expect(urls(fake)).toEqual([
      'https://openrouter.ai/api/v1/key',
      'https://openrouter.ai/api/v1/models',
    ])
    for (const [, init] of fake.mock.calls as unknown as [string, RequestInit][]) {
      expect(init.redirect).toBe('error')
    }
  })

  it('openrouter com chave recusada não lê os modelos públicos', async () => {
    const fake = replying(401)
    expect(await testProviderKey(input('openrouter'), asFetch(fake))).toEqual({
      status: 'invalid_key',
      models: [],
    })
    expect(fake).toHaveBeenCalledTimes(1)
  })
})

describe('testProviderKey: AI_TRANSPORT=fake', () => {
  beforeEach(() => vi.stubEnv('AI_TRANSPORT', 'fake'))

  it.each([
    ['chave-ok-teste', 'ok'],
    ['outra-chave-teste', 'invalid_key'],
  ])('%s vira %s, sem rede', async (apiKey, expected) => {
    const fake = vi.fn()
    const models =
      expected === 'ok' ? ['modelo-a', 'modelo-b', 'text-embedding-teste', 'whisper-teste'] : []
    expect(await testProviderKey({ ...input(), apiKey }, asFetch(fake))).toEqual({
      status: expected,
      models,
    })
    expect(fake).not.toHaveBeenCalled()
  })

  it('em produção sem a liberação explícita é recusado', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('AI_ALLOW_FAKE_IN_PRODUCTION', '')
    const fake = vi.fn()
    const error: Error = await testProviderKey(input(), asFetch(fake)).then(
      (result) => new Error(`não recusou: ${result.status}`),
      (e: Error) => e,
    )
    expect(error.message).toContain('AI_TRANSPORT')
    expect(error.message).not.toContain(KEY)
    expect(fake).not.toHaveBeenCalled()
  })

  it('em produção com AI_ALLOW_FAKE_IN_PRODUCTION=1 vale', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('AI_ALLOW_FAKE_IN_PRODUCTION', '1')
    expect(await testProviderKey(input(), asFetch(vi.fn()))).toMatchObject({ status: 'ok' })
  })

  it('400 só conta como chave recusada no Google', async () => {
    vi.stubEnv('AI_TRANSPORT', '')
    const bad = vi.fn(async () => new Response(null, { status: 400 })) as unknown as typeof fetch
    const input = { apiKey: 'chave-de-teste', baseUrl: null }
    expect(await testProviderKey({ ...input, provider: 'google' }, bad)).toMatchObject({
      status: 'invalid_key',
    })
    expect(await testProviderKey({ ...input, provider: 'openai' }, bad)).toMatchObject({
      status: 'unreachable',
    })
  })
})
