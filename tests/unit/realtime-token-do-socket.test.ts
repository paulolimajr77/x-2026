// Porte do Deskcomm (realtime-token-do-socket): quem diz ao socket do Realtime qual é o token.
// Sem isto o socket assina com a chave anon, responde SUBSCRIBED e nunca entrega nada, em
// silêncio. O caso do hook `useRealtimeChannel` está em realtime-channel.test.tsx.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const setAuth = vi.fn(async () => {})
const removeAllChannels = vi.fn(async () => [])
vi.mock('@supabase/ssr', () => ({
  createBrowserClient: vi.fn(() => ({ realtime: { setAuth }, removeAllChannels })),
}))

type Browser = typeof import('@/lib/supabase/browser')
type Callback = () => Promise<string>

const soCodigo = (fonte: string) =>
  fonte.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '')

const resposta = (access_token: string | undefined, expires_at: number | null = null) => ({
  ok: true,
  json: async () => ({ data: { access_token, expires_at } }),
})
const daquiA = (segundos: number) => Math.floor(Date.now() / 1000) + segundos

let browser: Browser

/** A callback que foi de fato passada ao createBrowserClient: é ela que o socket consulta. */
async function callbackInstalada(): Promise<Callback> {
  const { createBrowserClient } = await import('@supabase/ssr')
  browser.createClient()
  const opts = vi.mocked(createBrowserClient).mock.calls.at(-1)?.[2] as {
    realtime?: { accessToken?: Callback }
  }
  if (!opts.realtime?.accessToken) throw new Error('nenhuma callback accessToken no realtime')
  return opts.realtime.accessToken
}

beforeEach(async () => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key-de-teste')
  browser = await import('@/lib/supabase/browser')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('o token que o socket do Realtime usa', () => {
  it('a callback é a fonte da renovação e o bootstrap usa a mesma', () => {
    const fonte = soCodigo(readFileSync('lib/supabase/browser.ts', 'utf8'))
    expect(fonte).toMatch(/realtime:\s*\{\s*accessToken:/)
    expect(fonte).toMatch(/const token = await realtimeToken\(\)/)
    expect(fonte).toMatch(/await createClient\(\)\.realtime\.setAuth\(token\)/)
  })

  it('devolve o token da sessão, nunca a chave anon', async () => {
    const cb = await callbackInstalada()
    const fetcher = vi.fn().mockResolvedValue(resposta('jwt-do-usuario'))
    vi.stubGlobal('fetch', fetcher)
    await expect(cb()).resolves.toBe('jwt-do-usuario')
    expect(fetcher).toHaveBeenCalledWith('/api/v1/auth/realtime-token', expect.anything())
  })

  it('401 recusa sem token anônimo, e a próxima tentativa pede de novo', async () => {
    const cb = await callbackInstalada()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }))
    await expect(cb()).rejects.toThrow()
    const bom = vi.fn().mockResolvedValue(resposta('jwt-depois'))
    vi.stubGlobal('fetch', bom)
    await expect(cb()).resolves.toBe('jwt-depois')
    expect(bom).toHaveBeenCalledTimes(1)
  })

  it('rede caída recusa e não fica presa na falha', async () => {
    const cb = await callbackInstalada()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    await expect(cb()).rejects.toThrow()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resposta('jwt-volta')))
    await expect(cb()).resolves.toBe('jwt-volta')
  })

  it('200 sem token também não é sucesso', async () => {
    const cb = await callbackInstalada()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resposta(undefined)))
    await expect(cb()).rejects.toThrow()
  })

  it('vários canais juntos fazem UMA requisição', async () => {
    const cb = await callbackInstalada()
    const fetcher = vi.fn().mockResolvedValue(resposta('jwt-1'))
    vi.stubGlobal('fetch', fetcher)
    await Promise.all([cb(), cb(), cb()])
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('token com prazo é reusado; a menos de 60 s de vencer é renovado', async () => {
    const cb = await callbackInstalada()
    const longo = vi.fn().mockResolvedValue(resposta('jwt-longo', daquiA(3600)))
    vi.stubGlobal('fetch', longo)
    await cb()
    await cb()
    expect(longo).toHaveBeenCalledTimes(1)

    browser.resetRealtimeAuthentication()
    const curto = vi.fn().mockResolvedValue(resposta('jwt-curto', daquiA(50)))
    vi.stubGlobal('fetch', curto)
    await cb()
    await cb()
    expect(curto).toHaveBeenCalledTimes(2)
  })

  it('resposta do contexto anterior não alimenta o cache nem o bootstrap novo', async () => {
    let resolverVelha!: (value: unknown) => void
    const fetcher = vi
      .fn()
      .mockReturnValueOnce(new Promise((r) => (resolverVelha = r)))
      .mockResolvedValue(resposta('novo', daquiA(3600)))
    vi.stubGlobal('fetch', fetcher)
    const velha = browser.prepareRealtimeAuthentication()
    browser.resetRealtimeAuthentication()
    const nova = browser.prepareRealtimeAuthentication()
    resolverVelha(resposta('antigo', daquiA(3600)))
    await expect(velha).rejects.toThrow()
    await expect(nova).resolves.toBeUndefined()
    expect(setAuth).toHaveBeenCalledTimes(1)
    expect(setAuth).toHaveBeenCalledWith('novo')
    const cb = await callbackInstalada()
    await expect(cb()).resolves.toBe('novo')
  })

  it('sem token, o bootstrap recusa o canal em vez de entrar como anônimo', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }))
    await expect(browser.prepareRealtimeAuthentication()).rejects.toThrow()
    expect(setAuth).not.toHaveBeenCalled()
  })

  it('ao sair da caixa: os canais caem e o token guardado não serve ao próximo', async () => {
    browser.closeRealtime() // sem cliente criado não há o que fechar
    expect(removeAllChannels).not.toHaveBeenCalled()
    const cb = await callbackInstalada()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resposta('jwt-da-ana', daquiA(3600))))
    await cb()
    browser.closeRealtime()
    expect(removeAllChannels).toHaveBeenCalledTimes(1)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resposta('jwt-do-rui', daquiA(3600))))
    await expect(cb()).resolves.toBe('jwt-do-rui')
  })
})
