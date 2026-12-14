// 2.4r1: a rota que entrega ao socket do Realtime o token da sessão (porte do Deskcomm).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({ getUser: vi.fn(), getSession: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth }) }))

import { GET } from '@/app/api/v1/auth/realtime-token/route'

const call = (headers: Record<string, string> = {}) =>
  GET(new Request('https://c.pt/api/v1/auth/realtime-token', { headers }))

beforeEach(() => {
  vi.clearAllMocks()
  auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
  auth.getSession.mockResolvedValue({
    data: { session: { access_token: 'jwt-da-sessao', expires_at: 1800000000 } },
  })
})

describe('GET /api/v1/auth/realtime-token', () => {
  it('devolve o token da sessão e o prazo, sem guardar em cache', async () => {
    const res = await call({ 'sec-fetch-site': 'same-origin' })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store, max-age=0')
    await expect(res.json()).resolves.toEqual({
      data: { access_token: 'jwt-da-sessao', expires_at: 1800000000 },
    })
  })

  it('sem usuário conferido no servidor: 401 e nunca lê o token', async () => {
    auth.getUser.mockResolvedValue({ data: { user: null }, error: new Error('jwt expired') })
    const res = await call()
    expect(res.status).toBe(401)
    expect(res.headers.get('cache-control')).toBe('no-store, max-age=0')
    expect(auth.getSession).not.toHaveBeenCalled()
    expect(await res.text()).not.toContain('jwt-da-sessao')
  })

  it('erro na conferência recusa mesmo com usuário no retorno', async () => {
    auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: new Error('x') })
    expect((await call()).status).toBe(401)
  })

  it('sessão sem token: 401', async () => {
    auth.getSession.mockResolvedValue({ data: { session: null } })
    const res = await call()
    expect(res.status).toBe(401)
    expect(res.headers.get('cache-control')).toBe('no-store, max-age=0')
  })

  it.each(['cross-site', 'same-site'])('pedido de outra origem (%s): 403', async (site) => {
    const res = await call({ 'sec-fetch-site': site })
    expect(res.status).toBe(403)
    expect(auth.getSession).not.toHaveBeenCalled()
  })
})
