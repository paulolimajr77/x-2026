// Ações dos agentes: o que vai para o banco (ferramentas e textos por propósito, nome da cópia) e
// como o erro do banco vira chave de agents.errors.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as actions from '@/lib/ai/agents/actions'
import { defaultToolIds } from '@/lib/ai/agents/tools'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-000000000001'

const spies = vi.hoisted(() => ({ rpc: vi.fn(), rows: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/tenancy/active-org', () => ({
  getActiveOrg: async () => ({ id: 'b0000000-0000-4000-8000-00000000000b' }),
}))
vi.mock('@/lib/auth/guards', () => ({
  checkPermission: async () => ({ allowed: true, scope: 'team' }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({
    rpc: spies.rpc,
    from: () => ({ select: () => ({ eq: spies.rows }) }),
  }),
}))
vi.mock('@/lib/observability/log-error', () => ({ logError: spies.logError }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))

const nameTaken = {
  code: '23505',
  message: 'duplicate key value violates unique constraint "ai_agents_name_unique"',
}

beforeEach(() => {
  vi.clearAllMocks()
  spies.rpc.mockResolvedValue({ data: ID, error: null })
})

describe('criar', () => {
  it.each(['reception', 'confirmation', 'finance'] as const)(
    '%s: ferramentas e textos do propósito',
    async (purpose) => {
      const result = await actions.createAgent(ORG, { name: ' Sofia ', purpose })
      expect(result).toEqual({ ok: true, id: ID })
      expect(spies.rpc).toHaveBeenCalledWith('create_ai_agent', {
        p_org: ORG,
        p_name: 'Sofia',
        p_purpose: purpose,
        p_display_name: `${purpose}.displayName`,
        p_system_prompt: `${purpose}.systemPrompt`,
        p_tool_ids: defaultToolIds(purpose),
      })
    },
  )

  it('nome vazio não chega ao banco', async () => {
    const result = await actions.createAgent(ORG, { name: ' ', purpose: 'other' })
    expect(result.error).toBe('invalidName')
    expect(spies.rpc).not.toHaveBeenCalled()
  })
})

describe('duplicar', () => {
  beforeEach(() => {
    spies.rows.mockResolvedValue({ data: [{ id: ID, name: 'Sofia' }], error: null })
  })
  const names = () => spies.rpc.mock.calls.map((c) => (c[1] as { p_name: string }).p_name)

  it('nome tomado entre a leitura e a gravação (23505): tenta o seguinte', async () => {
    spies.rpc.mockResolvedValueOnce({ data: null, error: nameTaken })
    expect((await actions.duplicateAgent(ORG, ID)).ok).toBe(true)
    expect(names()).toEqual(['Sofia (cópia)', 'Sofia (cópia 2)'])
  })

  it('desiste depois de três', async () => {
    spies.rpc.mockResolvedValue({ data: null, error: nameTaken })
    expect((await actions.duplicateAgent(ORG, ID)).error).toBe('nameTaken')
    expect(names()).toHaveLength(3)
  })

  it('agente que a clínica não tem', async () => {
    spies.rows.mockResolvedValue({ data: [], error: null })
    expect((await actions.duplicateAgent(ORG, ID)).error).toBe('agentNotFound')
    expect(spies.rpc).not.toHaveBeenCalled()
  })
})

describe('erro do banco vira chave', () => {
  it.each([
    [nameTaken, 'nameTaken'],
    [{ code: 'P0001', message: 'channel_session_offline' }, 'channelOffline'],
    [{ code: '42501', message: 'forbidden' }, 'forbidden'],
    [{ code: '22023', message: 'module_off' }, 'moduleOff'],
    [{ code: 'XX000', message: 'boom' }, 'generic'],
  ])('%o', async (error, key) => {
    spies.rpc.mockResolvedValue({ data: null, error })
    expect((await actions.publishAgent(ORG, ID, ID, '', null)).error).toBe(key)
    expect(spies.logError).toHaveBeenCalledTimes(key === 'generic' ? 1 : 0)
    // Toda chave devolvida tem texto nos dois idiomas.
    for (const messages of [ptBR, ptPT]) {
      expect((messages.agents.errors as Record<string, string>)[key], key).toBeTruthy()
    }
  })
})

describe('guardar rascunho: base de conhecimento', () => {
  const values = {
    displayName: 'Sofia',
    systemPrompt: 'Responde com simpatia.',
    model: null,
    channelIds: [],
    knowledgeSourceIds: [],
    knowledgeRequired: true,
    toolIds: ['handoff_to_human', 'send_message'],
    triggerConfig: {},
    settings: {},
  }
  const saved = { data: [{ version_id: ID, version_number: 2 }], error: null }

  it.each(['off', 'all', 'selected'] as const)(
    'knowledge_scope %s vai em p_config',
    async (scope) => {
      spies.rpc.mockResolvedValue(saved)
      const result = await actions.saveAgentDraft(
        ORG,
        ID,
        null,
        { ...values, knowledgeScope: scope },
        null,
      )
      expect(result.ok).toBe(true)
      const config = spies.rpc.mock.calls[0][1].p_config
      expect(config.knowledge_scope).toBe(scope)
    },
  )

  it('sem o campo ou com valor fora da lista, recusa sem chamar o banco', async () => {
    const without: Record<string, unknown> = { ...values }
    for (const bad of [without, { ...values, knowledgeScope: 'tudo' }]) {
      expect((await actions.saveAgentDraft(ORG, ID, null, bad, null)).ok).toBe(false)
    }
    expect(spies.rpc).not.toHaveBeenCalled()
  })
})

describe('prioridade e chaves da clínica', () => {
  it('prioridade vai ao banco e fora de 0 a 1000 recusa sem chamar', async () => {
    spies.rpc.mockResolvedValue({ data: null, error: null })
    expect((await actions.setAgentPriority(ORG, ID, 5)).ok).toBe(true)
    expect(spies.rpc).toHaveBeenCalledWith('set_ai_agent_priority', {
      p_org: ORG,
      p_agent: ID,
      p_priority: 5,
    })
    spies.rpc.mockClear()
    for (const bad of [-1, 1001, 1.5, 'x', null]) {
      const result = await actions.setAgentPriority(ORG, ID, bad)
      expect(result.error, String(bad)).toBe('invalidPriority')
    }
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('chave: só as duas conhecidas, com liga/desliga booleano', async () => {
    spies.rpc.mockResolvedValue({ data: null, error: null })
    expect((await actions.setAgentClinicKey(ORG, ID, 'charge_on_booking', true)).ok).toBe(true)
    expect(spies.rpc).toHaveBeenCalledWith('set_agent_clinic_key', {
      p_org: ORG,
      p_agent: ID,
      p_key: 'charge_on_booking',
      p_on: true,
    })
    spies.rpc.mockClear()
    expect((await actions.setAgentClinicKey(ORG, ID, 'outra', true)).ok).toBe(false)
    expect(
      // never: o teste passa de propósito um valor que o tipo recusa (o Zod tem de recusar também).
      (await actions.setAgentClinicKey(ORG, ID, 'register_dependent', 'sim' as never)).ok,
    ).toBe(false)
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('o campo que falhou volta para a tela rolar até ele', async () => {
    const result = await actions.saveAgentDraft(
      ORG,
      ID,
      null,
      {
        displayName: 'Sofia',
        systemPrompt: 'curto',
        model: null,
        channelIds: [],
        knowledgeScope: 'off',
        knowledgeSourceIds: [],
        knowledgeRequired: true,
        toolIds: ['handoff_to_human', 'send_message'],
        triggerConfig: {},
        settings: {},
      },
      null,
    )
    expect(result.field).toBe('systemPrompt')
    expect(spies.rpc).not.toHaveBeenCalled()
  })
})
