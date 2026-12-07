// 1.32-A: os dois lugares que gravam o cookie de sessão (cliente do servidor e proxy) usam as
// opções seguras. Sem isso o @supabase/ssr grava sem HttpOnly e com 400 dias.
import { describe, expect, it, vi } from 'vitest'
import { sessionCookieOptions } from '@/lib/supabase/cookie-options'

type Opts = {
  cookieOptions?: unknown
  cookies: {
    setAll: (c: { name: string; value: string; options: Record<string, unknown> }[]) => void
  }
}
const LIB_OPTIONS = { maxAge: 400 * 24 * 60 * 60, httpOnly: false, sameSite: 'lax', path: '/' }
const h = vi.hoisted(() => ({
  calls: [] as Opts[],
  renew: false,
  stored: [] as { name: string; options: Record<string, unknown> }[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@supabase/ssr', () => ({
  createServerClient: (_url: string, _key: string, opts: Opts) => {
    h.calls.push(opts)
    return {
      auth: {
        getUser: async () => {
          // Simula a renovação da sessão: a biblioteca grava com 400 dias e sem HttpOnly.
          if (h.renew)
            opts.cookies.setAll([{ name: 'sb-x-auth-token', value: 'v', options: LIB_OPTIONS }])
          return { data: { user: null } }
        },
      },
    }
  },
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll: () => [],
    set: (name: string, _v: string, options: Record<string, unknown>) =>
      h.stored.push({ name, options }),
  }),
  headers: async () => new Headers(),
}))
vi.mock('@/lib/supabase/env', () => ({
  supabasePublicEnv: () => ({ url: 'http://supabase.local', anonKey: 'anon' }),
}))

describe('cookie de sessão nos dois clientes', () => {
  it('cliente do servidor usa as opções seguras', async () => {
    const { createSupabaseServerClient } = await import('@/lib/supabase/server')
    h.calls.length = 0
    await createSupabaseServerClient()
    expect(h.calls[0]?.cookieOptions).toEqual(sessionCookieOptions())
    h.stored.length = 0
    h.calls[0].cookies.setAll([{ name: 'sb-x-auth-token', value: 'v', options: LIB_OPTIONS }])
    expect(h.stored[0]?.options).toEqual(sessionCookieOptions())
  })

  it('proxy usa as opções seguras', async () => {
    const { proxy } = await import('@/proxy')
    const { NextRequest } = await import('next/server')
    h.calls.length = 0
    await proxy(new NextRequest('http://localhost:3000/login'))
    expect(h.calls[0]?.cookieOptions).toEqual(sessionCookieOptions())
  })

  it('proxy regrava o cookie renovado com HttpOnly e 7 dias', async () => {
    const { proxy } = await import('@/proxy')
    const { NextRequest } = await import('next/server')
    h.renew = true
    try {
      const res = await proxy(new NextRequest('http://localhost:3000/login'))
      const header = res.headers.get('set-cookie') ?? ''
      expect(header).toMatch(/sb-x-auth-token=v/)
      expect(header).toMatch(/HttpOnly/i)
      expect(header).toMatch(/Max-Age=604800/)
    } finally {
      h.renew = false
    }
  })
})

describe('proxy: CSP só relatório com nonce (1.32-B)', () => {
  it('resposta e pedido levam a CSP com um nonce novo a cada vez', async () => {
    const { proxy } = await import('@/proxy')
    const { NextRequest } = await import('next/server')
    const a = await proxy(new NextRequest('http://localhost:3000/login'))
    const b = await proxy(new NextRequest('http://localhost:3000/login'))
    const cspA = a.headers.get('content-security-policy-report-only') ?? ''
    const cspB = b.headers.get('content-security-policy-report-only') ?? ''
    expect(cspA).toMatch(/'nonce-[A-Za-z0-9+/=]+'/)
    expect(cspA).not.toBe(cspB)
    expect(a.headers.get('content-security-policy')).toBeNull()
    // O Next lê o nonce do cabeçalho do PEDIDO; o proxy o repassa (x-middleware-request-*).
    expect(a.headers.get('x-middleware-request-content-security-policy-report-only')).toBe(cspA)
    expect(a.headers.get('x-middleware-request-x-nonce')).toBeTruthy()
  })

  it('redirecionamento para o login também leva a CSP', async () => {
    const { proxy } = await import('@/proxy')
    const { NextRequest } = await import('next/server')
    const res = await proxy(new NextRequest('http://localhost:3000/agenda'))
    expect(res.status).toBe(307)
    expect(res.headers.get('content-security-policy-report-only')).toBeTruthy()
  })

  it('/api/csp-report é pública (sem sessão não redireciona)', async () => {
    const { proxy } = await import('@/proxy')
    const { NextRequest } = await import('next/server')
    const res = await proxy(
      new NextRequest('http://localhost:3000/api/csp-report', { method: 'POST' }),
    )
    expect(res.headers.get('location')).toBeNull()
  })
})
