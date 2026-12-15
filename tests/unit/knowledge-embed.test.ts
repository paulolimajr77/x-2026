// Embedding do conhecimento (2.12b): família fixa por clínica, modelo fixo por família, 1536
// posições, reserva e registro da 2.7. Porte de lib/ai/embeddings/chave.ts e lib/ai/embed.ts do
// Deskcomm (c2b741e570); a escada vem do resolveAiChain daqui. Banco e provedor falsos.
import { MockEmbeddingModelV4 } from 'ai/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEmbeddingVector } from '@/lib/ai/fake-model'
import { resolveAiChain, type AiStep } from '@/lib/ai/resolve'
import { embedText, embedTexts } from '@/lib/ai/embed'
import { EMBEDDING_MODELS, resolveFamily } from '@/lib/knowledge/embedding-key'
import type { AppSupabaseClient } from '@/lib/supabase/types'

vi.mock('@/lib/ai/resolve', () => ({ resolveAiChain: vi.fn() }))

const ORG = 'aaaaaaaa-0000-4000-8000-000000000001'

type Provider = 'openai' | 'google' | 'custom'
const step = (provider: Provider, source: 'included' | 'own' = 'own'): AiStep => ({
  usable: true,
  source,
  origin: 'default',
  credentialId: `cred-${provider}-${source}`,
  provider,
  model: 'modelo-da-escada',
  apiKey: `chave-${provider}`,
  baseUrl: provider === 'custom' ? 'https://exemplo.test' : null,
})

function chain(steps: AiStep[]) {
  vi.mocked(resolveAiChain).mockResolvedValue({
    ok: true,
    organizationId: ORG,
    point: 'kb_index',
    moduleKey: 'ai_agent',
    allowanceUsdCents: 2000,
    steps,
  })
}

function fakeDb(options: { family?: string | null; pinReturns?: string } = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args })
    switch (name) {
      case 'ai_price_of':
        return {
          data: [
            {
              input_micros_per_mtok: 20_000,
              output_micros_per_mtok: 0,
              cached_input_micros_per_mtok: null,
              long_threshold_tokens: null,
              long_input_micros_per_mtok: null,
              long_output_micros_per_mtok: null,
              long_cached_input_micros_per_mtok: null,
              origin: 'manual',
            },
          ],
          error: null,
        }
      case 'ai_reserve':
        return { data: [{ reservation_id: 'reserva-1', outcome: 'ok' }], error: null }
      case 'ai_settle':
        return { data: { alert: null, used_micros: 0, allowance_usd_cents: 2000 }, error: null }
      case 'knowledge_pin_embedding_family':
        return { data: options.pinReturns ?? args.p_family, error: null }
      default:
        throw new Error(`rpc inesperada: ${name}`)
    }
  }
  const from = (table: string) => {
    if (table !== 'org_settings') throw new Error(`tabela inesperada: ${table}`)
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({
        data: { knowledge_embedding_family: options.family ?? null },
        error: null,
      }),
    }
    return query
  }
  const of = (name: string) => calls.filter((c) => c.name === name).map((c) => c.args)
  return { client: { rpc, from } as unknown as AppSupabaseClient, of }
}

type Seen = { model: string; apiKey: string; values: string[] }
function embedderOf(options: { dimension?: number; drop?: number } = {}) {
  const seen: Seen[] = []
  const embedModel = (target: { model: string; apiKey: string }) =>
    new MockEmbeddingModelV4({
      modelId: target.model,
      maxEmbeddingsPerCall: 100,
      doEmbed: async ({ values }) => {
        seen.push({ model: target.model, apiKey: target.apiKey, values: [...values] })
        const vectors = values.map((v) =>
          fakeEmbeddingVector(v).slice(0, options.dimension ?? 1536),
        )
        return {
          embeddings: vectors.slice(0, vectors.length - (options.drop ?? 0)),
          usage: { tokens: 12 },
          warnings: [],
        }
      },
    })
  return { seen, embedModel }
}

beforeEach(() => {
  vi.mocked(resolveAiChain).mockReset()
})

describe('embedTexts', () => {
  it('usa o modelo FIXO da família, não o da escada, e devolve 1536 posições na ordem', async () => {
    chain([step('openai')])
    const { client, of } = fakeDb()
    const { seen, embedModel } = embedderOf()
    const result = await embedTexts(
      client,
      { organizationId: ORG, family: 'openai', texts: ['um', 'dois', 'três'], purpose: 'kb_index' },
      { embedModel },
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.model).toBe(EMBEDDING_MODELS.openai)
    expect(seen[0]?.model).toBe('text-embedding-3-small')
    expect(result.embeddings).toHaveLength(3)
    expect(result.embeddings.every((v) => v.length === 1536)).toBe(true)
    expect(result.embeddings[1]).toEqual(fakeEmbeddingVector('dois'))
    expect((of('ai_settle')[0]?.p_usage as { purpose: string }).purpose).toBe('kb_index')
  })

  it('a família gravada não troca quando só há chave da outra: no_key, sem chamar o provedor', async () => {
    chain([step('google')])
    const { client } = fakeDb()
    const { seen, embedModel } = embedderOf()
    const result = await embedTexts(
      client,
      { organizationId: ORG, family: 'openai', texts: ['oi'], purpose: 'kb_index' },
      { embedModel },
    )
    expect(result).toEqual({ ok: false, reason: 'no_key' })
    expect(seen).toHaveLength(0)
  })

  it('pula degraus de outra família e de provedor próprio, e usa o da família', async () => {
    chain([step('google', 'included'), step('custom'), step('openai')])
    const { client } = fakeDb()
    const { seen, embedModel } = embedderOf()
    const result = await embedTexts(
      client,
      { organizationId: ORG, family: 'openai', texts: ['oi'], purpose: 'kb_search' },
      { embedModel },
    )
    expect(result.ok).toBe(true)
    expect(seen.map((s) => s.apiKey)).toEqual(['chave-openai'])
  })

  it('dimensão diferente de 1536 falha, sem devolver vetor', async () => {
    chain([step('openai')])
    const { client } = fakeDb()
    const { embedModel } = embedderOf({ dimension: 768 })
    const result = await embedTexts(
      client,
      { organizationId: ORG, family: 'openai', texts: ['oi'], purpose: 'kb_index' },
      { embedModel },
    )
    expect(result).toEqual({ ok: false, reason: 'invalid' })
  })

  it('o provedor devolver menos vetores do que textos falha (o próprio pacote recusa: vale tentar de novo)', async () => {
    chain([step('openai')])
    const { client } = fakeDb()
    const { embedModel } = embedderOf({ drop: 1 })
    const result = await embedTexts(
      client,
      { organizationId: ORG, family: 'openai', texts: ['a', 'b'], purpose: 'kb_index' },
      { embedModel },
    )
    expect(result).toEqual({ ok: false, reason: 'failed' })
  })

  it('lista vazia não chama nada', async () => {
    const { client } = fakeDb()
    const { seen, embedModel } = embedderOf()
    const result = await embedTexts(
      client,
      { organizationId: ORG, family: 'openai', texts: [], purpose: 'kb_index' },
      { embedModel },
    )
    expect(result).toEqual({ ok: true, embeddings: [], model: 'text-embedding-3-small' })
    expect(seen).toHaveLength(0)
    expect(resolveAiChain).not.toHaveBeenCalled()
  })

  it('módulo de IA desligado vira module_off', async () => {
    vi.mocked(resolveAiChain).mockResolvedValue({ ok: false, reason: 'module_off' })
    const { client } = fakeDb()
    const result = await embedTexts(
      client,
      { organizationId: ORG, family: 'openai', texts: ['oi'], purpose: 'kb_index' },
      { embedModel: embedderOf().embedModel },
    )
    expect(result).toEqual({ ok: false, reason: 'module_off' })
  })

  it('embedText devolve um vetor só', async () => {
    chain([step('google')])
    const { client } = fakeDb()
    const result = await embedText(
      client,
      { organizationId: ORG, family: 'google', text: 'pergunta', purpose: 'kb_search' },
      { embedModel: embedderOf().embedModel },
    )
    expect(result.ok && result.embedding).toEqual(fakeEmbeddingVector('pergunta'))
    expect(result.ok && result.model).toBe('gemini-embedding-001')
  })
})

describe('resolveFamily', () => {
  it('família já gravada vale, sem olhar a escada', async () => {
    const { client } = fakeDb({ family: 'google' })
    expect(await resolveFamily(client, ORG, 'kb_index')).toEqual({ ok: true, family: 'google' })
    expect(resolveAiChain).not.toHaveBeenCalled()
  })

  it('busca sem família gravada: nada foi indexado ainda', async () => {
    const { client } = fakeDb()
    expect(await resolveFamily(client, ORG, 'kb_search')).toEqual({ ok: false, reason: 'unpinned' })
  })

  it('indexação grava a família do primeiro degrau openai/google da escada', async () => {
    chain([step('custom'), step('google', 'included'), step('openai')])
    const { client, of } = fakeDb()
    expect(await resolveFamily(client, ORG, 'kb_index')).toEqual({ ok: true, family: 'google' })
    expect(of('knowledge_pin_embedding_family')).toEqual([{ p_org: ORG, p_family: 'google' }])
  })

  it('vale a família que o banco devolve quando outra indexação gravou antes', async () => {
    chain([step('google')])
    const { client } = fakeDb({ pinReturns: 'openai' })
    expect(await resolveFamily(client, ORG, 'kb_index')).toEqual({ ok: true, family: 'openai' })
  })

  it('escada só com provedor próprio ou sem chave: no_key e nada é gravado', async () => {
    chain([step('custom')])
    const { client, of } = fakeDb()
    expect(await resolveFamily(client, ORG, 'kb_index')).toEqual({ ok: false, reason: 'no_key' })
    expect(of('knowledge_pin_embedding_family')).toHaveLength(0)
  })

  it('módulo desligado vira module_off', async () => {
    vi.mocked(resolveAiChain).mockResolvedValue({ ok: false, reason: 'module_off' })
    const { client } = fakeDb()
    expect(await resolveFamily(client, ORG, 'kb_index')).toEqual({
      ok: false,
      reason: 'module_off',
    })
  })
})
