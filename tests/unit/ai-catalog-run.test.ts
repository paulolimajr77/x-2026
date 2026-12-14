// OpenRouter (tradução), plano de sincronização e a rodada. Porte de catalogo-openrouter.test.ts,
// catalogo-sincronizar.test.ts e sync-model-catalog/route.test.ts do Deskcomm.
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  dollarsPerTokenToMicros,
  translateOpenRouter,
  translateOpenRouterModel,
  type CatalogRow,
  type OpenRouterModel,
} from '@/lib/ai/catalog-sync/openrouter'
import { planSync, SANITY_FLOOR, SuspiciousCatalogError } from '@/lib/ai/catalog-sync/plan'
import { syncModelsDev, syncOpenRouter, syncStaleSources } from '@/lib/ai/catalog-sync/run'
import { runCatalogSync } from '@/workers/agent/catalog'
import modelsDevFixture from '@/tests/fixtures/ai-catalog/models-dev.json'
import openRouterFixture from '@/tests/fixtures/ai-catalog/openrouter.json'

afterEach(() => vi.unstubAllGlobals())

const OPUS: OpenRouterModel = {
  id: 'anthropic/claude-opus-5-fast',
  name: 'Claude Opus 5 (Fast)',
  context_length: 1_000_000,
  architecture: { input_modalities: ['text', 'image', 'file'] },
  pricing: { prompt: '0.00001', completion: '0.00005', input_cache_read: '0.000001' },
  supported_parameters: ['max_tokens', 'tools'],
}

describe('dólares por token viram micros por 1 milhão de tokens', () => {
  it.each([
    ['0.00001', 10_000_000],
    ['0.000000015', 15_000],
    ['0.0000001', 100_000],
    ['0.0000000000001', 1],
    ['0.0000000000015', 2],
    ['0', 0],
    ['0.01', 10_000_000_000],
  ])('%s → %i', (value, micros) => {
    expect(dollarsPerTokenToMicros(value)).toBe(micros)
  })

  it.each([null, undefined, '', '   ', '-1', 'abc', '0.02'])(
    'desconhecido (%s) é null, nunca zero',
    (value) => {
      expect(dollarsPerTokenToMicros(value)).toBeNull()
    },
  )
})

describe('tradução da OpenRouter', () => {
  it('traduz o modelo inteiro, sem campo a mais', () => {
    expect(translateOpenRouterModel(OPUS)).toEqual({
      provider: 'openrouter',
      model_id: 'anthropic/claude-opus-5-fast',
      display_name: 'Claude Opus 5 (Fast)',
      context_window: 1_000_000,
      input_micros_per_mtok: 10_000_000,
      output_micros_per_mtok: 50_000_000,
      cache_read_micros_per_mtok: 1_000_000,
      supports_tools: true,
      supports_vision: true,
    })
  })

  it('ferramentas vêm de supported_parameters e visão das modalidades de entrada', () => {
    expect(translateOpenRouterModel({ ...OPUS, supported_parameters: null })?.supports_tools).toBe(
      false,
    )
    expect(
      translateOpenRouterModel({ ...OPUS, supported_parameters: ['max_tokens'] })?.supports_tools,
    ).toBe(false)
    expect(translateOpenRouterModel({ ...OPUS, architecture: null })?.supports_vision).toBe(false)
  })

  it('sem nome, o id é o rótulo; nome longo é cortado em 200', () => {
    expect(translateOpenRouterModel({ ...OPUS, name: null })?.display_name).toBe(OPUS.id)
    expect(translateOpenRouterModel({ ...OPUS, name: 'x'.repeat(300) })?.display_name).toHaveLength(
      200,
    )
  })

  it.each(['', '   ', 'com espaço', 'a'.repeat(121)])(
    'id que o banco recusa é descartado (%#)',
    (id) => {
      expect(translateOpenRouterModel({ ...OPUS, id })).toBeNull()
    },
  )

  it('janela de contexto fora da coluna integer vira null, sem derrubar o lote', () => {
    for (const context_length of [3_000_000_000, -1, 1.5]) {
      expect(translateOpenRouter([{ ...OPUS, context_length }])[0]?.context_window).toBeNull()
    }
  })

  it('remove id duplicado e descarta o inutilizável sem perder o resto', () => {
    const rows = translateOpenRouter([
      OPUS,
      { id: '' },
      { ...OPUS, name: 'Versão mais recente' },
      { id: 'x/y', pricing: null },
    ])
    expect(rows.map((r) => r.model_id)).toEqual([OPUS.id, 'x/y'])
    expect(rows[0]?.display_name).toBe('Versão mais recente')
    expect(rows[1]).toMatchObject({
      input_micros_per_mtok: null,
      output_micros_per_mtok: null,
      cache_read_micros_per_mtok: null,
    })
    expect(translateOpenRouter([])).toEqual([])
  })
})

const row = (model_id: string): CatalogRow => ({
  provider: 'openrouter',
  model_id,
  display_name: model_id,
  context_window: null,
  input_micros_per_mtok: 10,
  output_micros_per_mtok: 20,
  cache_read_micros_per_mtok: null,
  supports_tools: true,
  supports_vision: false,
})
const known = (model_id: string, deprecated = false) => ({
  model_id,
  deprecated_at: deprecated ? '2026-01-01T00:00:00Z' : null,
})
const many = (n: number) => Array.from({ length: n }, (_, i) => known(`m${i}`))

describe('plano de sincronização', () => {
  it('grava o que veio, deprecia o que sumiu e ressuscita o que voltou', () => {
    const plan = planSync(
      [row('a'), row('c')],
      [known('a'), known('b'), known('c', true), known('z', true)],
    )
    expect(plan.upsert.map((r) => r.model_id)).toEqual(['a', 'c'])
    expect(plan.deprecate).toEqual(['b'])
    expect(plan.revive).toEqual(['c'])
  })

  it('o plano nunca manda apagar', () => {
    expect(Object.keys(planSync([row('a')], [known('b')])).sort()).toEqual([
      'deprecate',
      'revive',
      'upsert',
    ])
  })

  it('abaixo do piso a rodada é recusada, com os dois números', () => {
    expect(SANITY_FLOOR).toBe(0.5)
    let caught: unknown
    try {
      planSync([row('m0')], many(100))
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(SuspiciousCatalogError)
    expect(caught).toMatchObject({ received: 1, known: 100 })
    expect(() => planSync([], many(10))).toThrow(SuspiciousCatalogError)
  })

  it('redução dentro do piso passa; a primeira rodada nunca é recusada', () => {
    const plan = planSync(
      Array.from({ length: 5 }, (_, i) => row(`m${i}`)),
      many(10),
    )
    expect([...plan.deprecate].sort()).toEqual(['m5', 'm6', 'm7', 'm8', 'm9'])
    expect(() => planSync([row('a')], [])).not.toThrow()
  })

  it('o piso só conta os ativos', () => {
    const existing = [
      ...Array.from({ length: 400 }, (_, i) => known(`velho${i}`, true)),
      known('a'),
      known('b'),
      known('c'),
    ]
    expect(() => planSync([row('a'), row('b')], existing)).not.toThrow()
  })
})

type Existing = { model_id: string; deprecated_at: string | null }
type Status = { source: string; synced_at: string; models: number }
type Args = { p_source?: string; p_rows?: CatalogRow[]; p_deprecate?: string[] }

function fakeDb(options: { existing?: Existing[]; status?: Status[]; failing?: string } = {}) {
  const rpc = vi.fn(async (name: string, args?: Args) => {
    if (name === options.failing) return { data: null, error: { message: 'banco indisponível' } }
    if (name === 'ai_catalog_status') return { data: options.status ?? [], error: null }
    if (name === 'ai_catalog_existing') {
      return { data: args?.p_source === 'openrouter' ? (options.existing ?? []) : [], error: null }
    }
    return {
      data: { written: args?.p_rows?.length, deprecated: args?.p_deprecate?.length },
      error: null,
    }
  })
  const applied = () =>
    rpc.mock.calls.filter(([name]) => name === 'ai_catalog_apply').map(([, args]) => args)
  return { db: { rpc } as never, rpc, applied }
}

describe('rodada da OpenRouter', () => {
  it('traduz, compara com o banco e grava tudo num só pedido', async () => {
    const { db, rpc, applied } = fakeDb({
      existing: [known('openai/gpt-6-luna', true), known('openrouter/auto'), known('sumiu/modelo')],
    })
    await expect(syncOpenRouter(db, async () => openRouterFixture)).resolves.toEqual({
      source: 'openrouter',
      received: 3,
      written: 3,
      deprecated: 1,
      revived: 1,
    })
    expect(rpc).toHaveBeenCalledWith('ai_catalog_existing', { p_source: 'openrouter' })
    expect(applied()).toEqual([
      {
        p_source: 'openrouter',
        p_rows: translateOpenRouter(openRouterFixture.data),
        p_deprecate: ['sumiu/modelo'],
      },
    ])
  })

  it.each([{}, { data: 'nada' }, null])(
    'resposta sem lista em data não grava (%#)',
    async (body) => {
      const { db, applied } = fakeDb()
      await expect(syncOpenRouter(db, async () => body)).rejects.toThrow(
        'catalogo_origem_shape_inesperado',
      )
      expect(applied()).toEqual([])
    },
  )

  it('resposta parcial não deprecia o catálogo em massa', async () => {
    const { db, applied } = fakeDb({ existing: many(100) })
    await expect(syncOpenRouter(db, async () => openRouterFixture)).rejects.toThrow(
      SuspiciousCatalogError,
    )
    expect(applied()).toEqual([])
  })

  it.each(['ai_catalog_existing', 'ai_catalog_apply'])('erro do banco em %s lança', async (rpc) => {
    const { db } = fakeDb({ failing: rpc })
    await expect(syncOpenRouter(db, async () => openRouterFixture)).rejects.toThrow()
  })

  it('consulta a fonte pública sem cache e com tempo limite; falha HTTP não grava', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)
    const { db, applied } = fakeDb()
    await expect(syncOpenRouter(db)).rejects.toThrow('catalogo_origem_status_503')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/models',
      expect.objectContaining({ cache: 'no-store', signal: expect.any(AbortSignal) }),
    )
    expect(applied()).toEqual([])
  })
})

const NOW = new Date('2026-12-14T12:00:00Z')
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString()
const status = (source: string, hours: number): Status => ({
  source,
  synced_at: hoursAgo(hours),
  models: 3,
})
const fetchers = () => ({
  openrouter: vi.fn(async (): Promise<unknown> => openRouterFixture),
  modelsDev: vi.fn(async (): Promise<unknown> => modelsDevFixture),
})

describe('fontes paradas (laço do worker)', () => {
  it('nunca sincronizadas: as duas rodam', async () => {
    const { db, applied } = fakeDb()
    await syncStaleSources(db, { now: NOW, fetchers: fetchers() })
    expect(
      applied()
        .map((a) => a?.p_source)
        .sort(),
    ).toEqual(['models.dev', 'openrouter'])
  })

  it('só a parada há mais de 24 h roda', async () => {
    const f = fetchers()
    const { db } = fakeDb({ status: [status('openrouter', 23.9), status('models.dev', 24.1)] })
    await syncStaleSources(db, { now: NOW, fetchers: f })
    expect(f.openrouter).not.toHaveBeenCalled()
    expect(f.modelsDev).toHaveBeenCalledTimes(1)
  })

  it('as duas em dia: nenhuma busca', async () => {
    const f = fetchers()
    const { db, applied } = fakeDb({
      status: [status('openrouter', 1), status('models.dev', 1)],
    })
    await syncStaleSources(db, { now: NOW, fetchers: f })
    expect(f.openrouter).not.toHaveBeenCalled()
    expect(f.modelsDev).not.toHaveBeenCalled()
    expect(applied()).toEqual([])
  })

  it.each([
    ['openrouter', 'models.dev'],
    ['models.dev', 'openrouter'],
  ])('falha em %s não impede %s, não lança e é registrada', async (broken, other) => {
    const f = fetchers()
    const failing = broken === 'openrouter' ? f.openrouter : f.modelsDev
    failing.mockRejectedValue(new Error('catalogo_origem_status_503'))
    const log = vi.fn()
    const { db, applied } = fakeDb()
    await expect(syncStaleSources(db, { now: NOW, fetchers: f, log })).resolves.toBeUndefined()
    expect(applied().map((a) => a?.p_source)).toEqual([other])
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ source: broken, code: 'catalogo_origem_status_503' }),
    )
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ source: other, written: 3 }))
  })

  it('o log leva só o código: nunca o corpo da resposta', async () => {
    const f = fetchers()
    f.openrouter.mockRejectedValue(new Error('<html>corpo-da-resposta</html>'))
    f.modelsDev.mockRejectedValue(new SyntaxError('Unexpected token: corpo-da-resposta'))
    const log = vi.fn()
    await syncStaleSources(fakeDb().db, { now: NOW, fetchers: f, log })
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'openrouter', code: 'unknown' }),
    )
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'models.dev', code: 'unknown' }),
    )
    expect(JSON.stringify(log.mock.calls)).not.toContain('corpo-da-resposta')
  })

  it('tempo esgotado e formato inesperado têm código próprio', async () => {
    const { db } = fakeDb()
    const log = vi.fn()
    await syncStaleSources(db, {
      now: NOW,
      log,
      fetchers: {
        openrouter: () => Promise.reject(new DOMException('x', 'TimeoutError')),
        modelsDev: async () => ({ openai: 'formato mudou' }),
      },
    })
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'openrouter', code: 'catalogo_tempo_esgotado' }),
    )
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'models.dev', code: 'catalogo_formato_inesperado' }),
    )
  })

  it('rodada recusada pelo piso é registrada como catalog_suspicious', async () => {
    const log = vi.fn()
    const { db } = fakeDb({ existing: many(100) })
    await syncStaleSources(db, { now: NOW, fetchers: fetchers(), log })
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'openrouter', code: 'catalog_suspicious' }),
    )
  })

  it('sem leitura do estado não lança', async () => {
    const { db } = fakeDb({ failing: 'ai_catalog_status' })
    await expect(syncStaleSources(db, { now: NOW, fetchers: fetchers() })).resolves.toBeUndefined()
  })

  it('a rodada dos nativos também serve sozinha com a resposta fixa', async () => {
    await expect(syncModelsDev(fakeDb().db, async () => modelsDevFixture)).resolves.toMatchObject({
      received: 3,
    })
  })
})

// O worker divide o processo com o envio de mensagens: o catálogo nunca pode derrubá-lo.
describe('resposta estranha do banco não derruba o worker', () => {
  const answering = (data: unknown) => ({ rpc: async () => ({ data, error: null }) }) as never

  it('estado nulo vira log e não busca na rede', async () => {
    const log = vi.fn()
    const openrouter = vi.fn()
    await syncStaleSources(answering(null), {
      log,
      fetchers: { openrouter, modelsDev: openrouter },
    })
    expect(log).toHaveBeenCalledWith({
      event: 'catalog_sync_failed',
      code: 'catalogo_estado_falhou',
    })
    expect(openrouter).not.toHaveBeenCalled()
  })

  it('gravação sem resposta é falha, não sucesso', async () => {
    await expect(syncModelsDev(answering(null), async () => modelsDevFixture)).rejects.toThrow(
      'catalogo_gravacao_falhou',
    )
  })

  it('o laço do worker sobrevive a uma rodada que lança', async () => {
    const stop = new AbortController()
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    const db = {
      rpc: async () => {
        stop.abort()
        throw new Error('rede caiu')
      },
    } as never
    await expect(runCatalogSync(db, stop.signal)).resolves.toBeUndefined()
    expect(out).toHaveBeenCalledWith(expect.stringContaining('catalog_sync_failed'))
    out.mockRestore()
  })
})
