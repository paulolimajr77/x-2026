// Estado único dos editores Simples e Completo: ida e volta com a versão, unidades e a regra do
// gatilho. O que sai daqui é o que o banco grava, então cada conversão tem o seu caso.
import { describe, expect, it } from 'vitest'
import {
  draftOf,
  editorValues,
  formSettings,
  hasAdvanced,
  microsOf,
  settingsOf,
  type EditorValues,
} from '@/lib/ai/agents/form'
import { agentDraftSchema } from '@/lib/ai/agents/validation'
import { ALWAYS_ON_TOOLS, defaultToolIds } from '@/lib/ai/agents/tools'

const A = '2f3b6f0a-6d3e-4f57-9b0a-2b7f1d7f9a11'
const B = '3f3b6f0a-6d3e-4f57-9b0a-2b7f1d7f9a12'

const base = (): EditorValues => ({
  ...editorValues(null),
  displayName: 'Sofia',
  systemPrompt: 'Responde com simpatia ao paciente.',
  toolIds: defaultToolIds('reception'),
})

describe('draftOf', () => {
  it('passar para uma pessoa e responder nunca saem, mesmo desligados na tela', () => {
    const out = draftOf({ ...base(), toolIds: ['clinic_info'] })
    expect(out.toolIds).toEqual(expect.arrayContaining([...ALWAYS_ON_TOOLS, 'clinic_info']))
    expect(new Set(out.toolIds).size).toBe(out.toolIds.length)
  })

  it('"Atender só" grava só a lista de origens, "Não atender" só a de exclusão, nunca as duas', () => {
    const only = draftOf({ ...base(), originRule: 'only', originIds: [A] }).triggerConfig
    expect(only).toMatchObject({ origin_channel_ids: [A] })
    expect(only).not.toHaveProperty('exclude_origin_channel_ids')
    const except = draftOf({ ...base(), originRule: 'except', originIds: [A, B] }).triggerConfig
    expect(except).toMatchObject({ exclude_origin_channel_ids: [A, B] })
    expect(except).not.toHaveProperty('origin_channel_ids')
    const all = draftOf({ ...base(), originRule: 'all', originIds: [A] }).triggerConfig
    expect(all).not.toHaveProperty('origin_channel_ids')
    expect(all).not.toHaveProperty('exclude_origin_channel_ids')
  })

  it('base de conhecimento: desligada = off; ligada leva a escolha', () => {
    expect(draftOf({ ...base(), useKnowledge: false }).knowledgeScope).toBe('off')
    expect(draftOf({ ...base(), useKnowledge: true, knowledgeChoice: 'all' }).knowledgeScope).toBe(
      'all',
    )
    expect(
      draftOf({ ...base(), useKnowledge: true, knowledgeChoice: 'selected' }).knowledgeScope,
    ).toBe('selected')
  })

  it('o que a tela monta por padrão passa no Zod', () => {
    expect(agentDraftSchema.safeParse(draftOf(base())).success).toBe(true)
  })
})

describe('unidades', () => {
  it('dólares viram micros; ilegível vira vazio (o Zod recusa)', () => {
    expect(microsOf('0,50')).toBe(500_000)
    expect(microsOf('2.5')).toBe(2_500_000)
    for (const bad of ['', '  ', 'abc']) expect(microsOf(bad)).toBe('')
  })

  it('segundos viram milissegundos e palavras-chave e frases viram listas', () => {
    const s = {
      ...formSettings(undefined),
      inbound_debounce_s: 2.5,
      reply_min_interval_s: '' as const,
      handoff_keywords: ' dor,  urgente ,, ',
      ignored_phone_phrases: 'ok\n\n  obrigado  \r\nfim',
    }
    const out = settingsOf(s)
    expect(out.inbound_debounce_ms).toBe(2500)
    expect(out.reply_min_interval_ms).toBeNull()
    expect(out.handoff_keywords).toEqual(['dor', 'urgente'])
    expect(out.ignored_phone_phrases).toEqual(['ok', 'obrigado', 'fim'])
  })

  it('ida e volta: o que sai do banco, volta igual', () => {
    const settings = settingsOf(formSettings(undefined))
    // never: settingsOf devolve as chaves do banco; formSettings espera o tipo da versão lida.
    expect(settingsOf(formSettings(settings as never))).toEqual(settings)
  })
})

describe('hasAdvanced', () => {
  it('versão de fábrica não tem ajuste avançado', () => {
    expect(hasAdvanced(base(), 'reception')).toBe(false)
  })

  it.each([
    ['modelo próprio', { model: { credentialId: A, provider: 'openai', model: 'gpt-5.5' } }],
    ['materiais escolhidos', { knowledgeChoice: 'selected' as const }],
    ['só pacientes', { audience: 'patients' as const }],
    ['só no horário', { businessHoursOnly: true }],
    ['origem', { originRule: 'only' as const, originIds: [A] }],
    ['ferramenta a menos', { toolIds: ['clinic_info'] }],
  ])('%s abre o Completo', (_, over) => {
    expect(hasAdvanced({ ...base(), ...over } as EditorValues, 'reception')).toBe(true)
  })
})
