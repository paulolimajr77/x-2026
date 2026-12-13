// Leitura da lista de modelos de cada provedor (2.6c).
import { describe, expect, it } from 'vitest'
import { parseModelList } from '@/lib/ai/model-list'

const data = (...ids: string[]) => ({ data: ids.map((id) => ({ id })) })

describe('parseModelList', () => {
  it.each(['openai', 'openrouter', 'deepseek', 'custom'] as const)(
    '%s: data[].id, sem próxima página',
    (provider) => {
      expect(parseModelList(provider, { ...data('modelo-b', 'modelo-a'), has_more: true })).toEqual(
        {
          models: ['modelo-a', 'modelo-b'],
          next: null,
        },
      )
    },
  )

  it('anthropic: próxima página só com has_more', () => {
    const page = { ...data('claude-x'), last_id: 'claude-x' }
    expect(parseModelList('anthropic', { ...page, has_more: true })).toEqual({
      models: ['claude-x'],
      next: 'claude-x',
    })
    expect(parseModelList('anthropic', { ...page, has_more: false })).toEqual({
      models: ['claude-x'],
      next: null,
    })
  })

  it('google: tira o prefixo models/ e segue o nextPageToken', () => {
    const models = [{ name: 'models/gemini-b' }, { name: 'models/gemini-a' }]
    expect(parseModelList('google', { models, nextPageToken: 'abc' })).toEqual({
      models: ['gemini-a', 'gemini-b'],
      next: 'abc',
    })
    expect(parseModelList('google', { models })).toMatchObject({ next: null })
  })

  it('ignora id fora do formato e não repete', () => {
    const json = data('z', 'a', 'z', 'com espaço', 'a?b', 'x'.repeat(121), '')
    expect(parseModelList('openai', json).models).toEqual(['a', 'z'])
  })

  it.each([
    ['nulo', null],
    ['texto', 'lixo'],
    ['número', 7],
    ['objeto vazio', {}],
    ['data não é lista', { data: 'x' }],
    ['itens sem id', { data: [null, 1, 'x', {}, { id: 5 }] }],
  ])('%s: lista vazia, sem erro', (_, json) => {
    for (const provider of ['openai', 'anthropic', 'google'] as const) {
      expect(parseModelList(provider, json)).toEqual({ models: [], next: null })
    }
  })
})
