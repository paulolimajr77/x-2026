// /admin/waha, proxy de saída (2.2r): só a plataforma; a senha é cifrada e nunca volta.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveWahaProxy, testWahaProxy } from '@/lib/admin/waha-actions'
import { decryptSecret, encryptSecret } from '@/lib/crypto/aes-gcm'

const ID = 'c0000000-0000-4000-8000-00000000000c'
const SECRET = 'senha-do-proxy-9999'

const spies = vi.hoisted(() => ({
  guard: vi.fn(),
  userRpc: vi.fn(),
  serviceRpc: vi.fn(),
  log: vi.fn(),
}))
vi.mock('server-only', () => ({}))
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
const form = (extra: Record<string, string> = {}) => {
  const fd = new FormData()
  const all = {
    target: 'channel',
    id: ID,
    scheme: 'http',
    server: 'proxy.test:3128',
    username: 'u',
    password: SECRET,
    ...extra,
  }
  for (const [k, v] of Object.entries(all)) fd.set(k, v)
  return fd
}

beforeEach(() => {
  vi.stubEnv('APP_ENCRYPTION_KEY', master)
  for (const spy of Object.values(spies)) spy.mockReset()
  spies.userRpc.mockResolvedValue({ error: null })
})

describe('proxy de saída na plataforma', () => {
  it.each([saveWahaProxy, testWahaProxy])('quem não é da plataforma é recusado', async (action) => {
    spies.guard.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(action(null, form())).rejects.toThrow('NEXT_REDIRECT')
    expect(spies.userRpc).not.toHaveBeenCalled()
    expect(spies.serviceRpc).not.toHaveBeenCalled()
  })

  it('grava a senha cifrada no contexto do canal e não a devolve', async () => {
    const result = await saveWahaProxy(null, form())
    expect(result).toEqual({ ok: true })
    const [name, args] = spies.userRpc.mock.calls[0]!
    expect(name).toBe('platform_set_channel_proxy')
    expect(args.p_keep_password).toBe(false)
    expect(JSON.stringify(args)).not.toContain(SECRET)
    expect(decryptSecret(args.p_password_ciphertext, master, `proxy:channel:${ID}`)).toBe(SECRET)
  })

  it('senha sem utilizador é recusada, não descartada', async () => {
    const result = await saveWahaProxy(null, form({ username: '' }))
    expect(result).toEqual({ ok: false, error: 'invalid_proxy' })
    expect(spies.userRpc).not.toHaveBeenCalled()
  })

  it('servidor, sem senha digitada: mantém a gravada', async () => {
    await saveWahaProxy(null, form({ target: 'server', password: '' }))
    expect(spies.userRpc).toHaveBeenCalledWith(
      'platform_set_waha_default_proxy',
      expect.objectContaining({
        p_server_id: ID,
        p_keep_password: true,
        p_password_ciphertext: null,
      }),
    )
  })

  it.each(['invalid_proxy', 'password_required', 'stale_proxy', 'channel_not_found'])(
    'erro %s do banco chega como chave de tela, sem a senha',
    async (message) => {
      spies.userRpc.mockResolvedValue({ error: { message } })
      const result = await saveWahaProxy(null, form())
      expect(result).toEqual({ ok: false, error: message })
      expect(JSON.stringify(spies.log.mock.calls)).not.toContain(SECRET)
    },
  )

  it('testar: a senha gravada não vai para outro endereço', async () => {
    spies.serviceRpc.mockResolvedValue({
      data: [
        {
          proxy: {
            scheme: 'http',
            servidor: 'outro.test:1',
            usuario: 'u',
            senha_cifrada: encryptSecret(SECRET, master, `proxy:channel:${ID}`),
          },
          proxy_context: `proxy:channel:${ID}`,
        },
      ],
      error: null,
    })
    const result = await testWahaProxy(null, form({ password: '', hasPassword: 'true' }))
    expect(result).toEqual({ ok: false, error: 'password_required' })
  })
})
