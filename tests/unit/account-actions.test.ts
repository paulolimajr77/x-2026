// Ações de Meu perfil: aba antiga (outra conta entrou no navegador) é recusada, e a troca de
// senha usa uma sessão nova sem registrar login falso nem deixar a antiga.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as account from '@/lib/account/actions'
import { INITIAL_ACCOUNT_STATE } from '@/lib/account/schema'

const ME = 'a0000000-0000-4000-8000-00000000000a'
const OTHER = 'b0000000-0000-4000-8000-00000000000b'
const ORG = 'c0000000-0000-4000-8000-00000000000c'
const SESSION = 'd0000000-0000-4000-8000-00000000000d'

const h = vi.hoisted(() => {
  const calls: string[] = []
  const state = {
    user: null as null | Record<string, unknown>,
    errors: {} as Record<string, { code?: string; status?: number; message?: string } | null>,
    aal: 'aal1',
    allowed: true,
  }
  const step = (name: string, data: unknown = {}) =>
    vi.fn(async () => {
      calls.push(name)
      return { data, error: state.errors[name] ?? null }
    })
  const rpc = vi.fn(async (name: string) => {
    calls.push(name)
    return { data: [], error: state.errors[name] ?? null }
  })
  const temp = {
    auth: {
      signInWithPassword: step('signIn'),
      updateUser: step('update'),
      signOut: step('temp.signOut'),
      getSession: step('temp.getSession', {
        session: { access_token: 'novo', refresh_token: 'novo-r' },
      }),
      mfa: { challengeAndVerify: step('mfa') },
    },
  }
  const cookie = {
    rpc,
    auth: {
      signOut: step('signOut.others'),
      setSession: step('setSession'),
      getSession: step('old.getSession', { session: { access_token: 'antigo' } }),
      mfa: {
        getAuthenticatorAssuranceLevel: vi.fn(async () => ({
          data: { currentLevel: state.aal },
          error: null,
        })),
      },
    },
  }
  const admin = {
    auth: { admin: { signOut: step('old.signOut') } },
    rpc: vi.fn(async () => ({ data: state.allowed, error: null })),
  }
  return {
    calls,
    state,
    temp,
    cookie,
    admin,
    audited: vi.fn(async () => null),
    server: vi.fn(async () => cookie),
    ephemeral: vi.fn(() => temp),
    log: vi.fn(async (action: string) => void calls.push(`log:${action}`)),
    recover: vi.fn(async () => ({ status: 'sent' })),
  }
})
vi.mock('@/lib/supabase/server', () => ({
  getSessionUser: async () => h.state.user,
  createAuditedServerClient: h.audited,
  createSupabaseServerClient: h.server,
  createSupabaseEphemeralClient: h.ephemeral,
}))
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: () => h.admin }))
vi.mock('@/lib/tenancy/active-org', () => ({ getActiveOrg: async () => ({ id: ORG }) }))
vi.mock('@/lib/auth/events', () => ({ logAuthEvent: h.log }))
vi.mock('@/lib/auth/recover', () => ({ requestPasswordReset: h.recover }))
vi.mock('@/lib/auth/client-ip', () => ({ authForwardHeaders: async () => ({}) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const form = (values: Record<string, string> = {}) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}
const passwords = (extra: Record<string, string> = {}) =>
  form({
    currentPassword: 'atual-123456',
    newPassword: 'nova-senha-123',
    confirmPassword: 'nova-senha-123',
    ...extra,
  })
const change = (data = passwords()) => account.changePassword(ME, INITIAL_ACCOUNT_STATE, data)

beforeEach(() => {
  vi.clearAllMocks()
  h.calls.length = 0
  h.state.errors = {}
  h.state.aal = 'aal1'
  h.state.allowed = true
  h.state.user = { id: ME, email: 'eu@teste.local', factors: [] }
})

describe('aba antiga de outra conta', () => {
  const actions: [string, (id: string) => Promise<{ error: string | null }>][] = [
    ['saveMyData', (id) => account.saveMyData(id, 'PT', INITIAL_ACCOUNT_STATE, form())],
    [
      'saveMyMembershipPrefs',
      (id) =>
        account.saveMyMembershipPrefs(ORG, id, INITIAL_ACCOUNT_STATE, form({ agendaColor: 'red' })),
    ],
    ['endSession', (id) => account.endSession(id, SESSION)],
    ['endOtherSessions', (id) => account.endOtherSessions(id)],
    ['changePassword', (id) => account.changePassword(id, INITIAL_ACCOUNT_STATE, passwords())],
    ['sendPasswordLink', (id) => account.sendPasswordLink(id)],
  ]

  it.each(actions)('%s recusa quando a sessão é de outra pessoa', async (_, call) => {
    for (const rendered of [OTHER, '']) {
      expect((await call(rendered)).error).toBe('accountChanged')
    }
    expect(h.audited).not.toHaveBeenCalled()
    expect(h.server).not.toHaveBeenCalled()
    expect(h.ephemeral).not.toHaveBeenCalled()
    expect(h.recover).not.toHaveBeenCalled()
  })
})

const withFactor = () => {
  h.state.user = {
    id: ME,
    email: 'eu@teste.local',
    factors: [{ id: 'f1', factor_type: 'totp', status: 'verified' }],
  }
}
const logged = () => h.calls.filter((c) => c.startsWith('log:'))

describe('trocar senha', () => {
  it('confere numa sessão nova, troca, adota a nova e só então encerra a antiga', async () => {
    expect((await change()).status).toBe('saved')
    expect(h.calls).toEqual([
      'signIn',
      'update',
      'temp.getSession',
      'old.getSession',
      'setSession',
      'old.signOut',
      'log:password_changed',
    ])
    expect(h.admin.auth.admin.signOut).toHaveBeenCalledWith('antigo', 'local')
  })

  it('senha atual errada: vai ao registro como falha de entrada e nada muda', async () => {
    h.state.errors.signIn = { code: 'invalid_credentials', status: 400 }
    expect((await change()).error).toBe('wrongPassword')
    expect(h.calls).toEqual(['signIn', 'log:login_failed'])
    expect(h.log).toHaveBeenCalledWith('login_failed', {
      email: 'eu@teste.local',
      provider: 'password',
    })
  })

  it('passado o limite por pessoa, nem pergunta ao Auth', async () => {
    h.state.allowed = false
    expect((await change()).error).toBe('rateLimited')
    expect(h.calls).toEqual([])
  })

  it('nova igual à atual é recusada antes de falar com o Auth', async () => {
    const result = await change(
      passwords({ newPassword: 'atual-123456', confirmPassword: 'atual-123456' }),
    )
    expect(result.fieldErrors.newPassword).toBe('samePassword')
    expect(h.calls).toEqual([])
  })

  it.each([
    [{ status: 429 }, 'rateLimited', 'signIn'],
    [{ code: 'same_password', status: 422 }, 'samePassword', 'update'],
    [{ code: 'weak_password', status: 422 }, 'weakPassword', 'update'],
  ])('recusa do Auth %j sem segundo fator: a sessão do navegador fica', async (error, key, at) => {
    h.state.errors[at] = error
    expect((await change()).error).toBe(key)
    expect(h.calls).not.toContain('setSession')
    expect(h.calls).not.toContain('old.signOut')
    expect(logged()).toEqual([])
    if (at === 'update') expect(h.calls.at(-1)).toBe('temp.signOut')
  })

  it('código aceito e troca recusada: o navegador passa para a sessão nova', async () => {
    withFactor()
    h.state.errors.update = { code: 'weak_password', status: 422 }
    expect((await change(passwords({ code: '123456' }))).error).toBe('weakPassword')
    expect(h.calls).toContain('setSession')
    expect(h.calls).not.toContain('temp.signOut')
    expect(logged()).toEqual([])
  })

  it('código errado: a sessão nova é encerrada', async () => {
    withFactor()
    h.state.errors.mfa = { code: 'mfa_verification_failed', status: 422 }
    expect((await change(passwords({ code: '123456' }))).error).toBe('invalidCode')
    expect(h.calls).toEqual(['signIn', 'mfa', 'temp.signOut'])
  })

  it('senha trocada mas o navegador não adota a sessão: pede para entrar de novo', async () => {
    h.state.errors.setSession = { message: 'falhou' }
    expect((await change()).error).toBe('changedSignInAgain')
    expect(h.calls).not.toContain('old.signOut')
    expect(h.calls).toContain('temp.signOut')
    expect(logged()).toEqual(['log:password_changed'])
  })

  it('confirmação diferente nem chega ao Auth', async () => {
    const result = await change(passwords({ confirmPassword: 'diferente-123' }))
    expect(result.fieldErrors.confirmPassword).toBe('mismatch')
    expect(h.calls).toEqual([])
  })

  it('com segundo fator verificado, exige o código e sobe a sessão nova antes de trocar', async () => {
    withFactor()
    expect((await change()).error).toBe('codeRequired')
    expect(h.calls).toEqual([])
    expect((await change(passwords({ code: '123456' }))).status).toBe('saved')
    expect(h.calls.slice(0, 3)).toEqual(['signIn', 'mfa', 'update'])
    expect(h.temp.auth.mfa.challengeAndVerify).toHaveBeenCalledWith({
      factorId: 'f1',
      code: '123456',
    })
  })

  it('quem não tem senha recebe o link pelo "esqueci minha senha"', async () => {
    expect((await account.sendPasswordLink(ME)).status).toBe('saved')
    const sent = (h.recover.mock.calls[0] as unknown[])[1] as FormData
    expect(sent.get('email')).toBe('eu@teste.local')
  })
})

describe('encerrar todas', () => {
  const run = () => account.endOtherSessions(ME)

  it('com a sessão válida, encerra e registra', async () => {
    expect((await run()).status).toBe('saved')
    expect(h.calls).toEqual(['my_sessions', 'signOut.others', 'log:session_ended'])
  })

  it('sessão que já não vale: não diz salvo nem registra', async () => {
    h.state.errors.my_sessions = { message: 'session_not_active' }
    expect((await run()).error).toBe('sessionNotActive')
    expect(h.calls).toEqual(['my_sessions'])
  })

  it('com segundo fator, só em aal2', async () => {
    withFactor()
    expect((await run()).error).toBe('mfaRequired')
    expect(h.calls).toEqual(['my_sessions'])
    h.state.aal = 'aal2'
    expect((await run()).status).toBe('saved')
  })
})
