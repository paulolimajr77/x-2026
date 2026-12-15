// "Usar a base de conhecimento" no editor Simples: a chave da tela vira o escopo do banco.
import { describe, expect, it } from 'vitest'
import { draftOf, editorValues } from '@/lib/ai/agents/form'
import type { AgentVersion } from '@/lib/ai/agents/read'

const version = (knowledgeScope: AgentVersion['knowledgeScope']) =>
  ({
    displayName: 'Sofia',
    systemPrompt: 'Responde com simpatia.',
    channelIds: [],
    model: null,
    knowledgeScope,
  }) as unknown as AgentVersion

describe('editorValues', () => {
  it('desligado só quando o escopo é "off" (ou não há versão)', () => {
    expect(editorValues(version('off')).useKnowledge).toBe(false)
    expect(editorValues(null).useKnowledge).toBe(false)
    expect(editorValues(version('all')).useKnowledge).toBe(true)
    expect(editorValues(version('selected')).useKnowledge).toBe(true)
  })
})

describe('draftOf', () => {
  const on = { ...editorValues(version('off')), useKnowledge: true }
  const off = { ...on, useKnowledge: false }

  it('ligar = todos os materiais', () => {
    expect(draftOf(on).knowledgeScope).toBe('all')
    expect(draftOf({ ...editorValues(null), useKnowledge: true }).knowledgeScope).toBe('all')
  })
  it('quem já lia só alguns continua assim', () => {
    expect(draftOf(editorValues(version('selected'))).knowledgeScope).toBe('selected')
    expect(draftOf(editorValues(version('all'))).knowledgeScope).toBe('all')
  })
  it('desligar = nenhum, e o campo da tela não vai para o banco', () => {
    const draft = draftOf(off)
    expect(draft.knowledgeScope).toBe('off')
    expect('useKnowledge' in draft).toBe(false)
  })
})
