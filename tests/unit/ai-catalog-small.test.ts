// Preço na tela, variante em lote, faixa de contexto longo e a lista do seletor. Porte de
// preco-do-modelo, variante-em-lote, pricing(-terra) e providers/[provider]/models do Deskcomm.
import { describe, expect, it } from 'vitest'
import { isBatchVariant } from '@/lib/ai/catalog-sync/batch-variant'
import { withLongTier } from '@/lib/ai/catalog-sync/long-tier'
import { catalogsByProvider, pickerModels, type CatalogModel } from '@/lib/ai/catalog-sync/picker'
import { formatUsdPerMtok } from '@/lib/ai/catalog-sync/price-label'
import { costMicros, type ModelPrice } from '@/lib/ai/pricing'

describe('preço por milhão na tela', () => {
  // Troca o espaço sem quebra do Intl por espaço comum.
  const plain = (micros: number, locale = 'pt-BR') =>
    formatUsdPerMtok(micros, locale)?.replace(/\s/g, ' ')

  it.each([
    [100_000, 'US$ 0,10'],
    [500_000, 'US$ 0,50'],
    [15_000_000, 'US$ 15,00'],
    [15_000, 'US$ 0,015'],
    [123_456, 'US$ 0,1235'],
    [0, 'US$ 0,00'],
  ])('%i micros → %s', (micros, label) => {
    expect(plain(micros)).toBe(label)
  })

  it('segue o idioma da tela', () => {
    expect(plain(15_000_000, 'en')).toBe('$15.00')
  })

  it.each([null, undefined, Number.NaN, -1])("preço desconhecido (%s) nunca é 'de graça'", (v) => {
    expect(formatUsdPerMtok(v, 'pt-BR')).toBeNull()
  })
})

describe('variante em lote', () => {
  it.each([
    'openai/gpt-6-luna:batch',
    'deepseek/deepseek-v4.1-flash:batch',
    '  openai/gpt-6-luna:BATCH ',
  ])('%s é lote', (id) => {
    expect(isBatchVariant(id)).toBe(true)
  })

  it.each([
    'openai/gpt-6-luna',
    'acme/batch-chat-1',
    'acme/modelo:batch-extra',
    'meta-llama/llama-3.1-8b-instruct:free',
    'openai/gpt-6-luna-pro',
    '',
    null,
    undefined,
  ])('%s não é lote', (id) => {
    expect(isBatchVariant(id)).toBe(false)
  })
})

const flat = (input: number, output: number, cached: number | null): ModelPrice => ({
  input,
  output,
  cached,
  longThreshold: null,
  longInput: null,
  longOutput: null,
  longCached: null,
})
const cost = (model: string, price: ModelPrice, inputTokens: number, outputTokens = 0, hit = 0) =>
  costMicros(withLongTier(model, price), [{ inputTokens, outputTokens, cachedTokens: hit }])

const TERRA = flat(1_000_000, 5_000_000, 50_000)
const LUNA = flat(100_000, 500_000, 10_000)
const TERRA_56 = flat(2_000_000, 12_000_000, 200_000)
const HAIKU = flat(100_000, 500_000, 10_000)

describe('faixa de contexto longo: OpenAI acima de 272 mil', () => {
  it.each(['gpt-6.1-terra', 'openai/gpt-6.1-terra', 'gpt-6-luna', 'gpt-5.6-terra'])(
    '%s: entrada e cache 2×, saída 1,5×',
    (model) => {
      expect(withLongTier(model, TERRA)).toEqual({
        ...TERRA,
        longThreshold: 272_000,
        longInput: 2_000_000,
        longCached: 100_000,
        longOutput: 7_500_000,
      })
    },
  )

  it('sem tarifa de cache, a faixa longa também não inventa uma', () => {
    expect(withLongTier('gpt-6-luna', flat(100_000, 500_000, null)).longCached).toBeNull()
  })

  it('Terra: só acima de 272 mil, na requisição inteira', () => {
    expect(cost('gpt-6.1-terra', TERRA, 272_000, 100_000)).toBe(772_000)
    expect(cost('gpt-6.1-terra', TERRA, 272_001, 100_000)).toBe(1_294_002)
    expect(cost('gpt-6.1-terra', TERRA, 1_000_000, 0, 1_000_000)).toBe(100_000)
  })

  it.each([
    ['gpt-6-luna', LUNA, 200_000, 70_000],
    ['gpt-6-luna', LUNA, 272_000, 77_200],
    ['gpt-6-luna', LUNA, 300_000, 135_000],
    ['gpt-5.6-terra', TERRA_56, 300_000, 3_000_000],
  ])('%s com %#: custo conferido com o Deskcomm', (model, price, inputTokens, micros) => {
    expect(cost(model, price, inputTokens, 100_000)).toBe(micros)
  })

  it('dois passos de 150 mil não somam para a faixa longa', () => {
    const step = { inputTokens: 150_000, outputTokens: 50_000, cachedTokens: 0 }
    expect(costMicros(withLongTier('gpt-6-luna', LUNA), [step, step])).toBe(80_000)
  })
})

describe('faixa de contexto longo: Claude Haiku 5.5 acima de 100 mil, 5×', () => {
  it.each([
    'claude-haiku-5-5',
    'claude-haiku-5.5',
    'anthropic/claude-haiku-5-5',
    'anthropic/claude-haiku-5.5',
    'anthropic/claude-haiku-5-5:beta',
    'anthropic/claude-haiku-5.5:beta',
    'claude-haiku-5-5-20260101',
  ])('%s', (model) => {
    expect(withLongTier(model, HAIKU)).toEqual({
      ...HAIKU,
      longThreshold: 100_000,
      longInput: 500_000,
      longOutput: 2_500_000,
      longCached: 50_000,
    })
  })

  it('exatamente 100 mil ainda é a tarifa base; um token a mais cobra 5×', () => {
    expect(cost('claude-haiku-5-5', HAIKU, 100_000, 10_000)).toBe(15_000)
    expect(cost('claude-haiku-5-5', HAIKU, 100_001, 10_000)).toBe(75_001)
  })
})

describe('sem faixa longa', () => {
  it.each([
    'anthropic/claude-haiku-5-5:free',
    'claude-haiku-4-5',
    'claude-haiku-5',
    'claude-haiku-5-50',
    'claude-haiku-5-5-1',
    'claude-haiku-55',
    'gpt-6.1-terra-pro',
    'gpt-6.1-sol',
    'gpt-6-luna-mini',
    'gpt-6.1-luna',
  ])('%s fica com o preço recebido', (model) => {
    expect(withLongTier(model, HAIKU)).toEqual(HAIKU)
  })
})

const item = (
  model: string,
  input: number | null = 1,
  tools = true,
  name = model,
): CatalogModel => ({ model, name, input, output: input, tools })
const ids = (models: CatalogModel[]) => models.map((m) => m.model)
const fromKey = (model: string) => ({
  model,
  name: model,
  input: null,
  output: null,
  tools: true,
})

describe('o que o seletor de modelo oferece', () => {
  const CATALOG = [
    item('gpt-5-mini'),
    item('text-embedding-3-small', 1, false),
    item('text-embedding-3-large', 1, false),
  ]

  it('não oferece modelo sem ferramenta, e ignora a lista da chave', () => {
    expect(
      ids(
        pickerModels({
          provider: 'openai',
          point: 'agent_turn',
          catalog: CATALOG,
          keyModels: ['outro-da-chave'],
        }),
      ),
    ).toEqual(['gpt-5-mini'])
  })

  it('não oferece a variante :batch', () => {
    const catalog = [
      item('openai/gpt-6-luna', 2),
      item('openai/gpt-6-luna:batch', 1),
      item('deepseek/deepseek-v4.1-flash', 3),
      item('deepseek/deepseek-v4.1-flash:batch', 1),
    ]
    expect(ids(pickerModels({ provider: 'openrouter', catalog, keyModels: [] }))).toEqual([
      'openai/gpt-6-luna',
      'deepseek/deepseek-v4.1-flash',
    ])
  })

  it('catálogo só com modelos sem ferramenta devolve lista vazia', () => {
    expect(
      pickerModels({
        provider: 'openai',
        catalog: CATALOG.filter((m) => !m.tools),
        keyModels: ['text-embedding-3-small'],
      }),
    ).toEqual([])
  })

  it('ordena por preço de entrada, desconhecido no fim, e depois por nome', () => {
    const catalog = [
      item('sem-preco', null),
      item('caro', 9),
      item('b', 1, true, 'Zeta'),
      item('a', 1, true, 'Alfa'),
      item('gratis', 0),
    ]
    expect(ids(pickerModels({ provider: 'openai', catalog, keyModels: [] }))).toEqual([
      'gratis',
      'a',
      'b',
      'caro',
      'sem-preco',
    ])
  })

  it.each([
    ['custom', CATALOG],
    ['deepseek', []],
  ] as const)('%s sem catálogo que valha usa os modelos da chave', (provider, catalog) => {
    expect(
      pickerModels({
        provider,
        point: 'agent_turn',
        catalog: [...catalog],
        keyModels: ['da-chave-1', 'da-chave-2'],
      }),
    ).toEqual([fromKey('da-chave-1'), fromKey('da-chave-2')])
  })

  it('especialista usa a chave, filtrada pelo uso; showAll mostra tudo', () => {
    const input = {
      provider: 'openai',
      point: 'kb_index',
      catalog: CATALOG,
      keyModels: ['gpt-5-mini', 'text-embedding-3-small'],
    } as const
    const call = (showAll?: boolean) =>
      pickerModels({
        ...input,
        catalog: [...input.catalog],
        keyModels: [...input.keyModels],
        showAll,
      })
    expect(call()).toEqual([fromKey('text-embedding-3-small')])
    expect(ids(call(true))).toEqual(['gpt-5-mini', 'text-embedding-3-small'])
  })
})

it('só usa o catálogo o provedor com linha sincronizada; só preço manual segue com a chave', () => {
  const row = (provider: string, model: string, manual: boolean) => ({
    provider,
    ...item(model),
    manual,
  })
  const catalogs = catalogsByProvider([
    row('openai', 'a', false),
    row('openai', 'b', true),
    row('deepseek', 'c', true),
  ])
  expect(Object.keys(catalogs)).toEqual(['openai'])
  expect(catalogs.openai).toEqual([item('a'), item('b')])
})
