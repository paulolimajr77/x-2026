// 1.32-E: falha de login sem encher o registro. Antes de gravar login_failed, o servidor pergunta
// ao banco (public.auth_failure_note, só service_role) se esta tentativa vira linha: 1ª do e-mail
// na janela de 15 min e teto global não atingido. A janela e o teto são cobertos pelo pgTAP 385;
// aqui, a ligação: o que vai ao banco (só o sha256 do e-mail), quando grava e que a resposta à
// tela é a mesma com ou sem linha.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  note: true as boolean | null,
  noteError: null as null | { message: string },
  rpc: vi.fn(),
  logAuthEvent: vi.fn(),
}))

vi.mock('next/headers', () => ({ cookies: async () => ({ delete: vi.fn() }) }))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`)
  },
}))
vi.mock('@/lib/auth/client-ip', () => ({ authForwardHeaders: async () => ({}) }))
vi.mock('@/lib/auth/origin', () => ({ canonicalOrigin: () => 'http://localhost:3000' }))
vi.mock('@/lib/auth/events', () => ({ logAuthEvent: h.logAuthEvent }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      signInWithPassword: async () => ({
        data: { user: null },
        error: { status: 400, message: 'Invalid login credentials' },
      }),
    },
  }),
  getSessionUser: async () => null,
}))
vi.mock('@/lib/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({
    rpc: async (name: string, args: unknown) => {
      h.rpc(name, args)
      return { data: h.note, error: h.noteError }
    },
  }),
}))

import { loginWithPassword } from '@/lib/auth/actions'

function form(email: string): FormData {
  const d = new FormData()
  d.set('email', email)
  d.set('password', 'senha-errada')
  return d
}

describe('falha de login e o registro (1.32-E)', () => {
  beforeEach(() => {
    h.note = true
    h.noteError = null
    h.rpc.mockReset()
    h.logAuthEvent.mockReset()
    h.logAuthEvent.mockResolvedValue(undefined)
  })

  it('manda ao banco só o sha256 do e-mail (minúsculo, sem espaços)', async () => {
    await loginWithPassword({ error: null }, form('  Maria@Clinica.PT '))
    const expected = createHash('sha256').update('maria@clinica.pt').digest('hex')
    expect(h.rpc).toHaveBeenCalledWith('auth_failure_note', { p_email_sha256: expected })
    expect(JSON.stringify(h.rpc.mock.calls)).not.toContain('maria')
  })

  it('1ª falha na janela: grava login_failed', async () => {
    h.note = true
    const res = await loginWithPassword({ error: null }, form('maria@clinica.pt'))
    expect(res).toEqual({ error: 'invalidCredentials' })
    expect(h.logAuthEvent).toHaveBeenCalledWith('login_failed', {
      email: 'maria@clinica.pt',
      provider: 'password',
    })
  })

  it('repetida na janela (ou acima do teto): não grava, e a resposta é a mesma', async () => {
    h.note = false
    const res = await loginWithPassword({ error: null }, form('maria@clinica.pt'))
    expect(res).toEqual({ error: 'invalidCredentials' })
    expect(h.logAuthEvent).not.toHaveBeenCalled()
  })

  it('contador fora do ar: grava (lei 3: na dúvida, registra) e a resposta é a mesma', async () => {
    h.note = null
    h.noteError = { message: 'boom' }
    const res = await loginWithPassword({ error: null }, form('maria@clinica.pt'))
    expect(res).toEqual({ error: 'invalidCredentials' })
    expect(h.logAuthEvent).toHaveBeenCalledTimes(1)
  })

  it('entrada malformada nem consulta o contador', async () => {
    await loginWithPassword({ error: null }, form(''))
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.logAuthEvent).not.toHaveBeenCalled()
  })
})
