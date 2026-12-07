// 1.32-F: o e-mail de "Esqueci a senha" leva o prazo (exp = agora + 1 h) e a assinatura (sig).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkSignedLink } from '@/lib/auth/signed-link'

const SECRET = 'segredo-de-teste-com-tamanho-suficiente-123'

const h = vi.hoisted(() => ({
  tasks: [] as Array<() => Promise<void>>,
  sent: [] as { to: string; html?: string; text?: string; actionUrl?: string }[],
}))

vi.mock('server-only', () => ({}))
vi.mock('next-intl/server', () => ({ getLocale: async () => 'pt-BR' }))
vi.mock('next/server', () => ({ after: (t: () => Promise<void>) => h.tasks.push(t) }))
vi.mock('@/lib/auth/events', () => ({ logAuthEvent: vi.fn() }))
vi.mock('@/lib/auth/origin', () => ({ canonicalOrigin: () => 'https://clinica.exemplo' }))
vi.mock('@/lib/email/templates', () => ({
  resetPasswordEmail: ({ actionUrl }: { actionUrl: string }) => ({
    subject: 's',
    html: actionUrl,
    text: actionUrl,
    actionUrl,
  }),
}))
vi.mock('@/lib/email/send', () => ({
  sendEmail: async (msg: { to: string; actionUrl?: string }) => {
    h.sent.push(msg)
    return { ok: true }
  },
}))
vi.mock('@/lib/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({
    rpc: async () => ({ data: true, error: null }),
    auth: {
      admin: {
        generateLink: async () => ({
          data: { properties: { hashed_token: 'hash-123' } },
          error: null,
        }),
      },
    },
  }),
}))

import { requestPasswordReset } from '@/lib/auth/recover'

describe('link do e-mail de troca de senha (1.32-F)', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_LINK_SECRET', SECRET)
    h.tasks.length = 0
    h.sent.length = 0
  })

  it('leva exp de 1 hora e assinatura válida', async () => {
    const fd = new FormData()
    fd.set('email', 'maria@clinica.pt')
    const before = Math.floor(Date.now() / 1000)
    await requestPasswordReset({ status: 'idle' }, fd)
    for (const t of h.tasks) await t()
    expect(h.sent).toHaveLength(1)
    const url = new URL(h.sent[0].actionUrl ?? '')
    expect(url.pathname).toBe('/auth/accept')
    expect(url.searchParams.get('type')).toBe('recovery')
    expect(url.searchParams.get('token_hash')).toBe('hash-123')
    const exp = Number(url.searchParams.get('exp'))
    expect(exp).toBeGreaterThanOrEqual(before + 3600)
    expect(exp).toBeLessThanOrEqual(before + 3600 + 5)
    expect(
      checkSignedLink(
        'hash-123',
        'recovery',
        url.searchParams.get('exp'),
        url.searchParams.get('sig'),
        SECRET,
        before,
      ),
    ).toBe('valid')
  })
})
