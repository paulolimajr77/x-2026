// 1.32-F: link de troca de senha com prazo de 1 hora cobrado pelo app. Sem assinatura válida ou
// vencido, volta para /login?error=expired SEM gastar o token (verifyOtp não é chamado).
// Convite e entrada (invite, magiclink) seguem como estão.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { signedLinkParams } from '@/lib/auth/signed-link'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const SECRET = 'segredo-de-teste-com-tamanho-suficiente-123'

const h = vi.hoisted(() => ({
  verifyOtp: vi.fn(),
  rpc: vi.fn(),
  signOut: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`)
  },
}))
vi.mock('@/lib/auth/client-ip', () => ({ authForwardHeaders: async () => ({}) }))
vi.mock('@/lib/auth/events', () => ({ logAuthEvent: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { verifyOtp: h.verifyOtp, signOut: h.signOut },
    rpc: h.rpc,
  }),
}))

import { acceptEmailLink } from '@/lib/auth/accept'

function form(values: Record<string, string>): FormData {
  const d = new FormData()
  for (const [k, v] of Object.entries(values)) d.set(k, v)
  return d
}

async function destination(values: Record<string, string>): Promise<string> {
  try {
    await acceptEmailLink(form(values))
  } catch (err) {
    const m = /^REDIRECT:(.*)$/.exec((err as Error).message)
    if (m) return m[1]
    throw err
  }
  return 'sem-redirecionar'
}

describe('aceite do link de troca de senha (1.32-F)', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_LINK_SECRET', SECRET)
    h.verifyOtp.mockReset()
    h.verifyOtp.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
  })

  it('recuperação sem assinatura: expirado e o token não é gasto', async () => {
    expect(await destination({ token_hash: 'abc', type: 'recovery' })).toBe('/login?error=expired')
    expect(h.verifyOtp).not.toHaveBeenCalled()
  })

  it('recuperação vencida: expirado e o token não é gasto', async () => {
    const past = Math.floor(Date.now() / 1000) - 7200
    const p = signedLinkParams('abc', 'recovery', SECRET, past)
    expect(await destination({ token_hash: 'abc', type: 'recovery', ...p })).toBe(
      '/login?error=expired',
    )
    expect(h.verifyOtp).not.toHaveBeenCalled()
  })

  it('recuperação com prazo adulterado: expirado e o token não é gasto', async () => {
    const p = signedLinkParams('abc', 'recovery', SECRET, Math.floor(Date.now() / 1000))
    const forged = { ...p, exp: String(Number(p.exp) + 86_400) }
    expect(await destination({ token_hash: 'abc', type: 'recovery', ...forged })).toBe(
      '/login?error=expired',
    )
    expect(h.verifyOtp).not.toHaveBeenCalled()
  })

  it('recuperação válida: gasta o token e leva a definir a senha', async () => {
    const p = signedLinkParams('abc', 'recovery', SECRET, Math.floor(Date.now() / 1000))
    expect(await destination({ token_hash: 'abc', type: 'recovery', ...p })).toBe(
      '/auth/set-password',
    )
    expect(h.verifyOtp).toHaveBeenCalledWith({ type: 'recovery', token_hash: 'abc' })
  })

  it('convite continua sem assinatura (24 h do servidor de login)', async () => {
    expect(await destination({ token_hash: 'abc', type: 'invite' })).toBe('/auth/set-password')
    expect(h.verifyOtp).toHaveBeenCalledWith({ type: 'invite', token_hash: 'abc' })
  })

  it('magiclink sem assinatura: aviso de convite (pedir à clínica) e o token não é gasto', async () => {
    expect(await destination({ token_hash: 'abc', type: 'magiclink' })).toBe('/login?error=invite')
    expect(h.verifyOtp).not.toHaveBeenCalled()
  })

  it('troca de senha vencida reapresentada como magiclink: recusada sem gastar o token', async () => {
    const past = Math.floor(Date.now() / 1000) - 7200
    const p = signedLinkParams('abc', 'recovery', SECRET, past)
    expect(await destination({ token_hash: 'abc', type: 'magiclink', ...p })).toBe(
      '/login?error=invite',
    )
    expect(h.verifyOtp).not.toHaveBeenCalled()
  })

  it('texto "O link expirou. Peça outro." nos dois idiomas', () => {
    expect((ptBR.errors as Record<string, string>).expired).toBe('O link expirou. Peça outro.')
    expect((ptPT.errors as Record<string, string>).expired).toBeTruthy()
  })
})
