// /admin: a cota única de IA em dólar e os módulos de IA no cadastro da clínica. O banco é falso:
// o teste olha o que a ação manda gravar, em que ordem, e o que acontece quando um passo falha.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createClinic, setAiAllowance, setModule } from '@/lib/admin/actions'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'

const spies = vi.hoisted(() => ({ rpc: vi.fn(), redirect: vi.fn() }))

vi.mock('@/lib/admin/guard', () => ({ requirePlatformAdmin: async () => {} }))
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

type Reply = { data?: unknown; error?: { message: string; code?: string } | null }
let replies: Record<string, Reply>

beforeEach(() => {
  replies = {
    platform_email_has_account: { data: false },
    platform_create_clinic: { data: ORG },
    platform_get_clinic: { data: [{ name: 'Clínica X', locale: 'pt-PT' }] },
    platform_list_modules: {
      data: [
        { module_key: 'ai_agent', enabled: false, ai_allowance_cents: 2000 },
        { module_key: 'web_chat', enabled: false, ai_allowance_cents: null },
      ],
    },
  }
  spies.rpc.mockReset()
  spies.rpc.mockImplementation(async (fn: string) => ({
    data: null,
    error: null,
    ...replies[fn],
  }))
  spies.redirect.mockReset()
})

const calls = (fn: string) => spies.rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1])
const writes = () =>
  spies.rpc.mock.calls
    .map((c) => c[0] as string)
    .filter((fn) => /platform_(create|set|invite)/.test(fn))

function form(fields: Record<string, string>) {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}
const newClinic = (extra: Record<string, string>) =>
  form({
    name: 'Clínica X',
    country: 'PT',
    locale: 'pt-PT',
    timezone: 'Europe/Lisbon',
    adminEmail: 'dona@exemplo.pt',
    ...extra,
  })
const create = (extra: Record<string, string>) => createClinic({ error: null }, newClinic(extra))

describe('nova clínica com IA', () => {
  it('cria, liga os módulos de IA marcados e grava a cota única em centavos de dólar', async () => {
    await create({ module_ai_agent: 'on', module_ai_records: 'on', aiAllowance: '5' })
    expect(writes()).toEqual([
      'platform_create_clinic',
      'platform_set_module',
      'platform_set_module',
      'platform_set_ai_allowance',
      'platform_invite_first_admin',
    ])
    expect(calls('platform_set_module')).toEqual([
      { p_org: ORG, p_key: 'ai_agent', p_enabled: true, p_allowance_cents: null },
      { p_org: ORG, p_key: 'ai_records', p_enabled: true, p_allowance_cents: null },
    ])
    expect(calls('platform_set_ai_allowance')).toEqual([{ p_org: ORG, p_cents: 500 }])
    expect(spies.redirect).toHaveBeenCalledWith(`/admin/clinics/${ORG}`)
  })

  it('cota inválida: devolve o erro e nada é criado', async () => {
    for (const aiAllowance of ['abc', '-1', '1,234']) {
      expect(await create({ module_ai_agent: 'on', aiAllowance })).toEqual({
        error: 'invalidAllowance',
      })
    }
    expect(spies.rpc).not.toHaveBeenCalled()
    expect(spies.redirect).not.toHaveBeenCalled()
  })

  it('cota vazia: liga o módulo e não grava cota (vazio = sem cota)', async () => {
    await create({ module_internal_assistant: 'on', aiAllowance: '' })
    expect(calls('platform_set_module')).toHaveLength(1)
    expect(calls('platform_set_ai_allowance')).toEqual([])
    expect(spies.redirect).toHaveBeenCalledWith(`/admin/clinics/${ORG}`)
  })

  it('sem módulo de IA ligado, a cota é ignorada e nada de IA é gravado', async () => {
    await create({ aiAllowance: 'abc', module_web_chat: 'on' })
    expect(calls('platform_set_module')).toEqual([])
    expect(calls('platform_set_ai_allowance')).toEqual([])
    expect(spies.redirect).toHaveBeenCalledWith(`/admin/clinics/${ORG}`)
  })

  it.each(['platform_set_module', 'platform_set_ai_allowance'])(
    'falha em %s depois de criar: a clínica fica, o convite sai e a ficha avisa',
    async (fn) => {
      replies[fn] = { error: { message: 'falha' } }
      await create({ module_ai_agent: 'on', aiAllowance: '5' })
      expect(calls('platform_invite_first_admin')).toHaveLength(1)
      expect(spies.redirect).toHaveBeenCalledWith(`/admin/clinics/${ORG}?erro=aiNotSaved`)
    },
  )

  it('falha na IA e no convite: a ficha mostra os dois avisos', async () => {
    replies.platform_set_ai_allowance = { error: { message: 'falha' } }
    replies.platform_check_invite = { error: { message: 'clinic_already_has_members' } }
    await create({ module_ai_agent: 'on', aiAllowance: '5' })
    expect(spies.redirect).toHaveBeenCalledWith(
      `/admin/clinics/${ORG}?erro=aiNotSaved&erro=alreadyHasMembers`,
    )
  })

  it('o aviso tem o texto combinado nos dois idiomas', () => {
    for (const messages of [ptBR, ptPT]) {
      expect((messages.admin.errors as Record<string, string>).aiNotSaved).toBe(
        'Clínica criada, mas a IA não foi gravada: ajuste na ficha da clínica',
      )
    }
  })
})

describe('cota na ficha da clínica', () => {
  it.each([
    ['12,50', 1250],
    ['0', 0],
    ['', null],
  ])('"%s" grava %s centavos', async (aiAllowance, cents) => {
    expect(await setAiAllowance(ORG, form({ aiAllowance }))).toEqual({ error: null })
    expect(spies.rpc.mock.calls).toEqual([
      ['platform_set_ai_allowance', { p_org: ORG, p_cents: cents }],
    ])
  })

  it('valor recusado pelo banco aparece como cota inválida, não como erro genérico', async () => {
    replies.platform_set_ai_allowance = { error: { message: 'invalid_allowance' } }
    expect(await setAiAllowance(ORG, form({ aiAllowance: '5' }))).toEqual({
      error: 'invalidAllowance',
    })
  })

  it('texto inválido não chega ao banco', async () => {
    expect(await setAiAllowance(ORG, form({ aiAllowance: 'abc' }))).toEqual({
      error: 'invalidAllowance',
    })
    expect(spies.rpc).not.toHaveBeenCalled()
  })
})

describe('ligar e desligar módulo', () => {
  // A franquia antiga por módulo não é mais usada, mas pode ter valor gravado em produção:
  // mexer no interruptor não pode apagá-lo.
  it('devolve ao banco o valor antigo que o módulo já tinha', async () => {
    await setModule(ORG, 'ai_agent', form({ enabled: 'on' }))
    expect(calls('platform_set_module')).toEqual([
      { p_org: ORG, p_key: 'ai_agent', p_enabled: true, p_allowance_cents: 2000 },
    ])
  })

  it('módulo sem valor antigo vai com nulo', async () => {
    await setModule(ORG, 'web_chat', form({}))
    expect(calls('platform_set_module')).toEqual([
      { p_org: ORG, p_key: 'web_chat', p_enabled: false, p_allowance_cents: null },
    ])
  })

  it('sem conseguir ler o valor antigo, não grava', async () => {
    replies.platform_list_modules = { error: { message: 'falha' } }
    expect(await setModule(ORG, 'ai_agent', form({ enabled: 'on' }))).toEqual({
      error: 'generic',
    })
    expect(calls('platform_set_module')).toEqual([])
  })
})
