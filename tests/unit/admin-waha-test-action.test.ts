// /admin/waha, "Testar ligação" (2.2b). Regra de segurança: a chave GRAVADA só vai para o
// endereço gravado; endereço digitado só recebe chave digitada. O banco e a rede são falsos.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { testWahaServer } from '@/lib/admin/waha-actions'
import { encryptSecret } from '@/lib/crypto/aes-gcm'

const ID = 'c0000000-0000-4000-8000-00000000000c'
const SAVED_URL = 'http://waha-gravado:3000'
const SAVED_KEY = 'chave-gravada-segredo-1111'
const TYPED_URL = 'http://endereco-digitado:3000'
const TYPED_KEY = 'chave-digitada-segredo-2222'

const spies = vi.hoisted(() => ({
  guard: vi.fn(),
  serviceRpc: vi.fn(),
  userRpc: vi.fn(),
  log: vi.fn(),
  fetch: vi.fn(),
}))
vi.mock('@/lib/admin/guard', () => ({ requirePlatformAdmin: spies.guard }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: spies.log }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({ rpc: spies.userRpc }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({ rpc: spies.serviceRpc }),
}))

const master = Buffer.alloc(32, 7).toString('base64')

beforeEach(() => {
  vi.stubEnv('APP_ENCRYPTION_KEY', master)
  vi.stubGlobal('fetch', spies.fetch)
  for (const spy of Object.values(spies)) spy.mockReset()
  spies.serviceRpc.mockResolvedValue({
    data: [
      { base_url: SAVED_URL, api_key_ciphertext: encryptSecret(SAVED_KEY, master, `waha:${ID}`) },
    ],
    error: null,
  })
  spies.fetch.mockImplementation(async () => Response.json([]))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const run = (fields: Record<string, string>) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return testWahaServer(null, fd)
}
/** Para onde foi cada pedido e com qual chave. */
const sent = () =>
  spies.fetch.mock.calls.map(([url, init]) => ({
    origin: new URL(String(url)).origin,
    key: new Headers((init as RequestInit | undefined)?.headers).get('x-api-key'),
  }))

describe('servidor salvo, sem chave nova', () => {
  it('usa só o endereço e a chave gravados', async () => {
    const result = await run({ id: ID, baseUrl: SAVED_URL, apiKey: '' })
    expect(result.ok).toBe(true)
    expect(spies.serviceRpc).toHaveBeenCalledWith('waha_server_runtime', { p_server_id: ID })
    expect(sent().length).toBeGreaterThan(0)
    for (const request of sent()) expect(request).toEqual({ origin: SAVED_URL, key: SAVED_KEY })
    expect(JSON.stringify(result)).not.toContain(SAVED_KEY)
  })

  it('com outro endereço digitado, a chave gravada nunca vai para ele', async () => {
    const result = await run({ id: ID, baseUrl: TYPED_URL, apiKey: '' })
    expect(sent().filter((r) => r.origin !== SAVED_URL)).toEqual([])
    expect(JSON.stringify(result)).not.toContain(SAVED_KEY)
  })
})

describe('chave digitada', () => {
  it.each(['', ID])('testa o endereço digitado sem ler a chave gravada (id "%s")', async (id) => {
    const result = await run({ id, baseUrl: TYPED_URL, apiKey: TYPED_KEY })
    expect(result.ok).toBe(true)
    expect(spies.serviceRpc).not.toHaveBeenCalled()
    expect(sent().length).toBeGreaterThan(0)
    for (const request of sent()) expect(request).toEqual({ origin: TYPED_URL, key: TYPED_KEY })
    expect(JSON.stringify(result)).not.toContain(TYPED_KEY)
  })
})

describe('respostas', () => {
  const typed = () => run({ id: '', baseUrl: TYPED_URL, apiKey: TYPED_KEY })

  it('recusar a chave é diferente de não responder, e nada vaza', async () => {
    spies.fetch.mockImplementation(async () => new Response('no', { status: 401 }))
    const refused = await typed()
    spies.fetch.mockRejectedValue(new Error(`ECONNREFUSED ${TYPED_KEY}`))
    const silent = await typed()
    expect(refused.ok).toBe(false)
    expect(silent.ok).toBe(false)
    expect(refused.error).not.toBe(silent.error)
    expect(JSON.stringify([refused, silent, spies.log.mock.calls])).not.toContain(TYPED_KEY)
  })

  it('sem chave digitada e sem servidor salvo, nada sai', async () => {
    expect((await run({ id: '', baseUrl: TYPED_URL, apiKey: '' })).ok).toBe(false)
    expect(spies.fetch).not.toHaveBeenCalled()
  })

  it('quem não é administrador da plataforma não lê a chave nem faz pedido', async () => {
    spies.guard.mockRejectedValueOnce(new Error('NEXT_HTTP_ERROR_FALLBACK;404'))
    await expect(run({ id: ID, baseUrl: SAVED_URL, apiKey: '' })).rejects.toThrow('404')
    expect(spies.serviceRpc).not.toHaveBeenCalled()
    expect(spies.fetch).not.toHaveBeenCalled()
  })
})
