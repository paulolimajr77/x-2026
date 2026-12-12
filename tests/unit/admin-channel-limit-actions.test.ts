// /admin: o limite de números de WhatsApp na ficha e no cadastro da clínica. O banco é falso: o
// teste olha o que a ação manda gravar e o que acontece quando um passo falha.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createClinic, setMaxChannels } from '@/lib/admin/actions'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'

const spies = vi.hoisted(() => ({ rpc: vi.fn(), redirect: vi.fn(), guard: vi.fn() }))

vi.mock('@/lib/admin/guard', () => ({ requirePlatformAdmin: spies.guard }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: spies.redirect }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))
vi.mock('@/lib/auth/origin', () => ({ canonicalOrigin: () => 'http://localhost:3000' }))
vi.mock('@/lib/email/send', () => ({ sendEmail: async () => ({ ok: true }) }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({ rpc: spies.rpc }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({
    rpc: async () => ({ data: true }),
    auth: {
      admin: { generateLink: async () => ({ data: { properties: { hashed_token: 'h' } } }) },
    },
  }),
}))

let failures: Record<string, string>

beforeEach(() => {
  failures = {}
  const data: Record<string, unknown> = {
    platform_email_has_account: false,
    platform_create_clinic: ORG,
    platform_get_clinic: [{ name: 'Clínica X', locale: 'pt-PT' }],
  }
  spies.guard.mockReset()
  spies.redirect.mockReset()
  spies.rpc.mockReset()
  spies.rpc.mockImplementation(async (fn: string) => ({
    data: data[fn] ?? null,
    error: failures[fn] ? { message: failures[fn] } : null,
  }))
})

const calls = (fn: string) => spies.rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1])

function form(fields: Record<string, string>) {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}

describe('limite de números na ficha da clínica', () => {
  it.each(['1', '3', '50'])('%s é gravado', async (maxChannels) => {
    expect(await setMaxChannels(ORG, form({ maxChannels }))).toEqual({ error: null })
    expect(spies.rpc.mock.calls).toEqual([
      ['platform_set_max_channels', { p_org: ORG, p_max: Number(maxChannels) }],
    ])
  })

  it.each(['', '0', '51', '-1', '1.5', 'abc'])('"%s" não chega ao banco', async (maxChannels) => {
    expect(await setMaxChannels(ORG, form({ maxChannels }))).toEqual({
      error: 'invalidMaxChannels',
    })
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['invalid_max_channels', 'invalidMaxChannels'],
    ['below_current_usage', 'belowCurrentUsage'],
  ])('recusa do banco %s vira %s', async (message, error) => {
    failures.platform_set_max_channels = message
    expect(await setMaxChannels(ORG, form({ maxChannels: '2' }))).toEqual({ error })
  })

  it('quem não é administrador da plataforma não grava', async () => {
    spies.guard.mockRejectedValueOnce(new Error('NEXT_HTTP_ERROR_FALLBACK;404'))
    await expect(setMaxChannels(ORG, form({ maxChannels: '2' }))).rejects.toThrow('404')
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('o erro novo tem texto nos dois idiomas', () => {
    for (const messages of [ptBR, ptPT]) {
      expect((messages.admin.errors as Record<string, string>).invalidMaxChannels).toBeTruthy()
    }
  })
})

describe('nova clínica com limite de números', () => {
  const create = (maxChannels: string) =>
    createClinic(
      { error: null },
      form({
        name: 'Clínica X',
        country: 'PT',
        locale: 'pt-PT',
        timezone: 'Europe/Lisbon',
        adminEmail: 'dona@exemplo.pt',
        maxChannels,
      }),
    )

  it('diferente de 1: grava depois de criar', async () => {
    await create('3')
    expect(calls('platform_set_max_channels')).toEqual([{ p_org: ORG, p_max: 3 }])
    const order = spies.rpc.mock.calls.map((c) => c[0] as string)
    expect(order.indexOf('platform_set_max_channels')).toBeGreaterThan(
      order.indexOf('platform_create_clinic'),
    )
    expect(spies.redirect).toHaveBeenCalledWith(`/admin/clinics/${ORG}`)
  })

  it('padrão 1: não precisa gravar', async () => {
    await create('1')
    expect(calls('platform_create_clinic')).toHaveLength(1)
    expect(calls('platform_set_max_channels')).toEqual([])
  })

  it('falha no limite: a clínica fica, o convite sai e a ficha avisa', async () => {
    failures.platform_set_max_channels = 'falha'
    await create('3')
    expect(calls('platform_invite_first_admin')).toHaveLength(1)
    expect(spies.redirect).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^/admin/clinics/${ORG}\\?erro=\\w+$`)),
    )
  })
})
