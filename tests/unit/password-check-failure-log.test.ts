// 1.36-j: "Reconfirmar a senha" (trocar a senha em Meu perfil) com a senha atual errada passa pelo
// mesmo contador do login (public.auth_failure_note, 1.32-E): só vira login_failed no registro
// quando o contador deixa. A resposta à tela é a mesma com ou sem linha.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { changePassword } from '@/lib/account/actions'
import { INITIAL_ACCOUNT_STATE } from '@/lib/account/schema'

const ME = 'a0000000-0000-4000-8000-00000000000a'
const EMAIL = 'Eu@Teste.local'

const h = vi.hoisted(() => ({
  note: true as boolean | null,
  noteError: null as null | { message: string },
  rpc: vi.fn(),
  log: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  getSessionUser: async () => ({ id: ME, email: EMAIL, factors: [] }),
  createAuditedServerClient: vi.fn(async () => null),
  createSupabaseServerClient: vi.fn(async () => ({ auth: {} })),
  createSupabaseEphemeralClient: () => ({
    auth: {
      signInWithPassword: async () => ({
        data: { user: null, session: null },
        error: { code: 'invalid_credentials', status: 400, message: 'Invalid login credentials' },
      }),
      signOut: async () => ({ error: null }),
    },
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({
    rpc: async (name: string, args: unknown) => {
      h.rpc(name, args)
      // O limite de tentativas da troca de senha deixa passar; o contador responde h.note.
      if (name === 'allow_email_request') return { data: true, error: null }
      if (name === 'auth_failure_note') return { data: h.note, error: h.noteError }
      return { data: null, error: { message: `rpc inesperada: ${name}` } }
    },
    auth: { admin: { signOut: async () => ({ error: null }) } },
  }),
}))
vi.mock('@/lib/auth/events', () => ({ logAuthEvent: h.log }))
vi.mock('@/lib/auth/recover', () => ({ requestPasswordReset: vi.fn() }))
vi.mock('@/lib/auth/client-ip', () => ({ authForwardHeaders: async () => ({}) }))
vi.mock('@/lib/tenancy/active-org', () => ({ getActiveOrg: async () => null }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => ({ delete: vi.fn() }), headers: vi.fn() }))

const wrong = () => {
  const data = new FormData()
  data.set('currentPassword', 'senha-errada-123')
  data.set('newPassword', 'nova-senha-123')
  data.set('confirmPassword', 'nova-senha-123')
  return changePassword(ME, INITIAL_ACCOUNT_STATE, data)
}
const noteCalls = () => h.rpc.mock.calls.filter(([name]) => name === 'auth_failure_note')

beforeEach(() => {
  h.note = true
  h.noteError = null
  h.rpc.mockReset()
  h.log.mockReset()
  h.log.mockResolvedValue(undefined)
})

describe('trocar a senha com a senha atual errada (1.36-j)', () => {
  it('pergunta ao contador do login, mandando só o sha256 do e-mail', async () => {
    await wrong()
    const expected = createHash('sha256').update('eu@teste.local').digest('hex')
    expect(noteCalls()).toEqual([['auth_failure_note', { p_email_sha256: expected }]])
    expect(JSON.stringify(noteCalls())).not.toContain('teste.local')
  })

  it('contador deixa: grava login_failed', async () => {
    h.note = true
    expect((await wrong()).error).toBe('wrongPassword')
    expect(h.log).toHaveBeenCalledWith('login_failed', { email: EMAIL, provider: 'password' })
  })

  it('repetida na janela (ou acima do teto): não grava, e a resposta é a mesma', async () => {
    h.note = false
    expect((await wrong()).error).toBe('wrongPassword')
    expect(noteCalls()).toHaveLength(1)
    expect(h.log).not.toHaveBeenCalled()
  })

  it('contador fora do ar: grava (lei 3) e a resposta é a mesma', async () => {
    h.note = null
    h.noteError = { message: 'boom' }
    expect((await wrong()).error).toBe('wrongPassword')
    expect(h.log).toHaveBeenCalledTimes(1)
  })
})
