// Tradução do models.dev e gravação dos modelos nativos (porte de models-dev.test.ts do Deskcomm).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { translateModelsDev } from '@/lib/ai/catalog-sync/models-dev'
import { pickerModels } from '@/lib/ai/catalog-sync/picker'
import { syncModelsDev } from '@/lib/ai/catalog-sync/run'
import fixture from '@/tests/fixtures/ai-catalog/models-dev.json'

function model(id: string) {
  return {
    id,
    name: id,
    tool_call: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    limit: { context: 1_050_000 },
    cost: { input: 1, output: 5 },
  }
}

function response() {
  return {
    openai: { models: { 'gpt-6.1-terra': model('gpt-6.1-terra') } },
    anthropic: { models: { 'claude-opus-5-5': model('claude-opus-5-5') } },
    google: { models: { 'gemini-3.6-flash': model('gemini-3.6-flash') } },
  }
}

function fakeDb(error: { message: string } | null = null) {
  const rpc = vi.fn(async (name: string, args?: { p_rows?: unknown[] }) => {
    if (name === 'ai_catalog_apply') {
      return { data: error ? null : { written: args?.p_rows?.length, deprecated: 0 }, error }
    }
    return { data: [], error: null }
  })
  return { db: { rpc } as never, rpc }
}

afterEach(() => vi.unstubAllGlobals())

describe('descoberta de modelos nativos', () => {
  it('preserva os ids nativos e traduz preço em micros, cache, ferramentas e visão', () => {
    const rows = translateModelsDev(fixture)
    expect(rows.map((r) => `${r.provider}/${r.model_id}`)).toEqual([
      'openai/gpt-6.1-terra',
      'anthropic/claude-haiku-5-5',
      'google/gemini-3.6-flash',
    ])
    expect(rows[0]).toEqual({
      provider: 'openai',
      model_id: 'gpt-6.1-terra',
      display_name: 'GPT-6.1 Terra',
      context_window: 1_050_000,
      input_micros_per_mtok: 1_000_000,
      output_micros_per_mtok: 5_000_000,
      cache_read_micros_per_mtok: 50_000,
      supports_tools: true,
      supports_vision: true,
    })
    expect(rows[2]).toMatchObject({
      input_micros_per_mtok: 750_000,
      output_micros_per_mtok: 3_750_000,
      cache_read_micros_per_mtok: null,
      supports_vision: false,
    })
  })

  it('o ruído do ponto flutuante não vira um micro a mais', () => {
    const r = response()
    r.openai.models['gpt-6.1-terra'].cost = { input: 0.07, output: 1.1 }
    expect(translateModelsDev(r)[0]).toMatchObject({
      input_micros_per_mtok: 70_000,
      output_micros_per_mtok: 1_100_000,
    })
  })

  it('aposentado, sem ferramentas ou de saída que não é texto fica no catálogo COM preço, mas não escolhível', () => {
    const r = response()
    r.openai.models['gpt-6.1-terra'].tool_call = false
    r.anthropic.models['claude-opus-5-5'].modalities.output = ['audio']
    const rows = translateModelsDev({
      ...r,
      google: { models: { old: { ...model('old'), status: 'deprecated' } } },
    })
    expect(rows.map((m) => [m.model_id, m.supports_tools, m.input_micros_per_mtok])).toEqual([
      ['gpt-6.1-terra', false, 1_000_000],
      ['claude-opus-5-5', false, 1_000_000],
      ['old', false, 1_000_000],
    ])
  })

  it('modelo sem preço e que não é de conversa não entra (nada a precificar)', () => {
    const r = response()
    const rows = translateModelsDev({
      ...r,
      openai: {
        models: {
          ...r.openai.models,
          semcusto: { ...model('semcusto'), tool_call: false, cost: undefined },
        },
      },
    })
    expect(rows.map((m) => m.model_id)).not.toContain('semcusto')
  })

  it('embeddings entram com o preço do models.dev (entrada por 1 M; saída 0), mesmo deprecated', () => {
    const embedding = (id: string, input: number, extra: object = {}) => ({
      id,
      name: id,
      tool_call: false,
      type: 'embedding',
      modalities: { input: ['text'], output: ['text'] },
      limit: { context: 8192 },
      cost: { input, output: 0 },
      ...extra,
    })
    const r = response()
    const rows = translateModelsDev({
      ...r,
      openai: {
        models: {
          ...r.openai.models,
          'text-embedding-3-small': embedding('text-embedding-3-small', 0.02),
          'text-embedding-3-large': embedding('text-embedding-3-large', 0.13),
        },
      },
      google: {
        models: {
          ...r.google.models,
          'gemini-embedding-001': embedding('gemini-embedding-001', 0.15, { status: 'deprecated' }),
        },
      },
    })
    const price = (id: string) => rows.find((m) => m.model_id === id)
    expect(price('text-embedding-3-small')).toMatchObject({
      input_micros_per_mtok: 20_000,
      output_micros_per_mtok: 0,
      supports_tools: false,
    })
    expect(price('text-embedding-3-large')?.input_micros_per_mtok).toBe(130_000)
    expect(price('gemini-embedding-001')).toMatchObject({
      input_micros_per_mtok: 150_000,
      supports_tools: false,
    })
    // O que se escolhe para conversar continua o de antes: nenhum embedding no seletor.
    const offered = (provider: string) =>
      pickerModels({
        provider,
        catalog: rows
          .filter((m) => m.provider === provider)
          .map((m) => ({
            model: m.model_id,
            name: m.display_name,
            input: m.input_micros_per_mtok,
            output: m.output_micros_per_mtok,
            tools: m.supports_tools,
          })),
        keyModels: [],
      }).map((m) => m.model)
    expect(offered('openai')).toEqual(['gpt-6.1-terra'])
    expect(offered('google')).toEqual(['gemini-3.6-flash'])
  })

  it('modelo de tempo real (voz) tem preço mas não é escolhível', () => {
    const r = response()
    const rows = translateModelsDev({
      ...r,
      openai: {
        models: {
          ...r.openai.models,
          'gpt-realtime-2.1': { ...model('gpt-realtime-2.1'), type: 'realtime' },
        },
      },
    })
    expect(rows.filter((m) => m.supports_tools).map((m) => m.model_id)).toEqual([
      'gpt-6.1-terra',
      'claude-opus-5-5',
      'gemini-3.6-flash',
    ])
    expect(rows.find((m) => m.model_id === 'gpt-realtime-2.1')?.input_micros_per_mtok).toBe(
      1_000_000,
    )
  })

  it('modelo de imagem com contexto zero não impede descobrir os de conversa', () => {
    const r = response()
    const image = {
      ...model('imagem'),
      tool_call: false,
      modalities: { input: ['text'], output: ['image'] },
      limit: { context: 0 },
    }
    expect(
      translateModelsDev({ ...r, openai: { models: { ...r.openai.models, imagem: image } } }),
    ).toHaveLength(4)
  })

  it('preço ausente é desconhecido; preço zero permanece zero', () => {
    const r = response()
    expect(
      translateModelsDev({
        ...r,
        openai: { models: { novo: { ...model('novo'), cost: undefined } } },
      })[0]?.input_micros_per_mtok,
    ).toBeNull()
    r.openai.models['gpt-6.1-terra'].cost.input = 0
    expect(translateModelsDev(r)[0]?.input_micros_per_mtok).toBe(0)
  })

  it.each([
    {},
    { ...response(), anthropic: undefined },
    { openai: response().openai, anthropic: response().anthropic },
    { ...response(), openai: { models: { trocado: model('outro') } } },
    {
      ...response(),
      openai: { models: { novo: { ...model('novo'), cost: { input: -1 } } } },
    },
  ])('recusa a resposta inválida inteira, antes de tocar no banco (%#)', async (r) => {
    const { db, rpc } = fakeDb()
    await expect(syncModelsDev(db, async () => r)).rejects.toThrow()
    expect(rpc).not.toHaveBeenCalled()
  })

  it.each([
    { ...response(), openai: { models: {} } },
    { ...response(), google: { models: { velho: { ...model('velho'), status: 'deprecated' } } } },
  ])('um dos três fabricantes sem modelo utilizável falha fechado (%#)', async (r) => {
    const { db, rpc } = fakeDb()
    await expect(syncModelsDev(db, async () => r)).rejects.toThrow('catalogo_nativo_vazio')
    expect(rpc).not.toHaveBeenCalled()
  })

  it('grava todas as linhas (o preço é atualizado) e nunca deprecia', async () => {
    const { db, rpc } = fakeDb()
    await expect(syncModelsDev(db, async () => fixture)).resolves.toMatchObject({
      source: 'models.dev',
      received: 3,
      written: 3,
      deprecated: 0,
    })
    expect(rpc).toHaveBeenCalledWith('ai_catalog_apply', {
      p_source: 'models.dev',
      p_rows: translateModelsDev(fixture),
      p_deprecate: [],
    })
  })

  it('erro de gravação é propagado; não declara sincronizado', async () => {
    const { db } = fakeDb({ message: 'banco indisponível' })
    await expect(syncModelsDev(db, async () => response())).rejects.toThrow()
  })

  it('consulta a fonte pública sem cache e com tempo limite; falha HTTP não grava', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)
    const { db, rpc } = fakeDb()
    await expect(syncModelsDev(db)).rejects.toThrow('catalogo_nativo_status_503')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://models.dev/api.json',
      expect.objectContaining({ cache: 'no-store', signal: expect.any(AbortSignal) }),
    )
    expect(rpc).not.toHaveBeenCalled()
  })
})
