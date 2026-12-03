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
    errors: {} as Record<string, { code?: string; status?: number } | null>,
  }
  const step = (name: string, data: unknown = {}) =>
    vi.fn(async () => {
      calls.push(name)
      return { data, error: state.errors[name] ?? null }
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
  const cookie = { auth: { signOut: step('old.signOut'), setSession: step('setSession') } }
  return {
    calls,
    state,
    temp,
    cookie,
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

describe('trocar senha', () => {
  it('confere a senha numa sessão nova, troca, encerra a antiga e adota a nova', async () => {
    expect((await change()).status).toBe('saved')
    expect(h.calls).toEqual([
      'signIn',
      'update',
      'temp.getSession',
      'old.signOut',
      'setSession',
      'log:password_changed',
    ])
    expect(h.cookie.auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it('senha atual errada: nada muda e nada é registrado', async () => {
    h.state.errors.signIn = { code: 'invalid_credentials', status: 400 }
    expect((await change()).error).toBe('wrongPassword')
    expect(h.calls).toEqual(['signIn'])
  })

  it.each([
    [{ status: 429 }, 'rateLimited', 'signIn'],
    [{ code: 'same_password', status: 422 }, 'samePassword', 'update'],
    [{ code: 'weak_password', status: 422 }, 'weakPassword', 'update'],
  ])('recusa do Auth %j', async (error, key, at) => {
    h.state.errors[at] = error
    expect((await change()).error).toBe(key)
    expect(h.calls).not.toContain('old.signOut')
    expect(h.calls.some((c) => c.startsWith('log:'))).toBe(false)
    // A sessão nova que chegou a abrir é encerrada.
    if (at === 'update') expect(h.calls).toContain('temp.signOut')
  })

  it('confirmação diferente nem chega ao Auth', async () => {
    const result = await change(passwords({ confirmPassword: 'diferente-123' }))
    expect(result.fieldErrors.confirmPassword).toBe('mismatch')
    expect(h.calls).toEqual([])
  })

  it('com segundo fator verificado, exige o código e sobe a sessão nova antes de trocar', async () => {
    h.state.user = {
      id: ME,
      email: 'eu@teste.local',
      factors: [{ id: 'f1', factor_type: 'totp', status: 'verified' }],
    }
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
