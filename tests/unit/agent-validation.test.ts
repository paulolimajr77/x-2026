import { describe, expect, it } from 'vitest'
import { agentCreateSchema, agentDraftSchema, publishErrorKey } from '@/lib/ai/agents/validation'

const draft = {
  displayName: 'Receção virtual',
  systemPrompt: 'És a receção virtual da clínica.',
  model: null,
  channelIds: [],
  knowledgeScope: 'off',
}

describe('rascunho do agente', () => {
  it('aceita o modelo do uso (nulo) e um modelo próprio completo', () => {
    expect(agentDraftSchema.safeParse(draft).success).toBe(true)
    const own = {
      credentialId: '2f3b6f0a-6d3e-4f57-9b0a-2b7f1d7f9a11',
      provider: 'openai',
      model: 'gpt-5.5',
    }
    expect(agentDraftSchema.safeParse({ ...draft, model: own }).success).toBe(true)
  })

  it('recusa instruções fora de 10 a 8000 caracteres, nome vazio e modelo pela metade', () => {
    const bad = [
      { ...draft, systemPrompt: 'curto' },
      { ...draft, systemPrompt: 'a'.repeat(8001) },
      { ...draft, displayName: '  ' },
      { ...draft, model: { provider: 'openai', model: 'gpt-5.5' } },
      { ...draft, channelIds: ['não é id'] },
      { ...draft, knowledgeScope: 'tudo' },
      { ...draft, knowledgeScope: undefined },
    ]
    for (const input of bad) expect(agentDraftSchema.safeParse(input).success).toBe(false)
  })

  it('criar pede nome e propósito conhecidos', () => {
    expect(agentCreateSchema.safeParse({ name: 'Cobranças', purpose: 'finance' }).success).toBe(
      true,
    )
    expect(agentCreateSchema.safeParse({ name: '', purpose: 'finance' }).success).toBe(false)
    expect(agentCreateSchema.safeParse({ name: 'X', purpose: 'vendas' }).success).toBe(false)
  })
})

describe('publishErrorKey', () => {
  it('traduz os códigos do banco e devolve null no desconhecido', () => {
    expect(publishErrorKey({ message: 'channel_session_offline' })).toBe('channelOffline')
    expect(publishErrorKey({ code: '42501', message: 'x' })).toBe('forbidden')
    expect(publishErrorKey({ message: 'boom' })).toBeNull()
  })
})
