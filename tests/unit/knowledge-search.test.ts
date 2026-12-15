// searchKnowledge (2.12b). Porte de lib/agent-engine/agent/search-knowledge.test.ts do Deskcomm
// (c2b741e570): piso -1 no banco e corte no limiar aqui, top_score sem NaN, telemetria que falha não
// derruba a busca, erros viram ensino ao modelo. Banco e provedor falsos.
import { MockEmbeddingModelV4 } from 'ai/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEmbeddingVector } from '@/lib/ai/fake-model'
import { resolveAiChain, type AiStep } from '@/lib/ai/resolve'
import { searchKnowledge } from '@/lib/knowledge/search'
import type { AppSupabaseClient } from '@/lib/supabase/types'

vi.mock('@/lib/ai/resolve', () => ({ resolveAiChain: vi.fn() }))

const ORG = 'aaaaaaaa-0000-4000-8000-000000000001'
const SRC = '11111111-1111-4111-8111-111111111111'

const openaiStep: AiStep = {
  usable: true,
  source: 'own',
  origin: 'default',
  credentialId: 'cred',
  provider: 'openai',
  model: 'x',
  apiKey: 'chave',
  baseUrl: null,
}

type Hit = {
  chunk_id: string
  source_id: string
  source_name: string
  content: string
  similarity: number
}
const hit = (similarity: number, id = 'c1'): Hit => ({
  chunk_id: id,
  source_id: SRC,
  source_name: 'Preços',
  content: `trecho ${id}`,
  similarity,
})

function fakeDb(options: { family?: string | null; hits?: Hit[]; recordFails?: boolean } = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args })
    switch (name) {
      case 'knowledge_match':
        return { data: options.hits ?? [], error: null }
      case 'knowledge_record_search':
        return options.recordFails
          ? { data: null, error: { code: 'XX000' } }
          : { data: null, error: null }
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
        return { data: [{ reservation_id: 'r', outcome: 'ok' }], error: null }
      case 'ai_settle':
        return { data: { alert: null, used_micros: 0, allowance_usd_cents: 2000 }, error: null }
      default:
        throw new Error(`rpc inesperada: ${name}`)
    }
  }
  const from = () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({
        data: {
          knowledge_embedding_family: options.family === undefined ? 'openai' : options.family,
        },
        error: null,
      }),
    }
    return query
  }
  const of = (name: string) => calls.filter((c) => c.name === name).map((c) => c.args)
  return { client: { rpc, from } as unknown as AppSupabaseClient, of }
}

const embedModel = (target: { model: string }) =>
  new MockEmbeddingModelV4({
    modelId: target.model,
    maxEmbeddingsPerCall: 100,
    doEmbed: async ({ values }) => ({
      embeddings: values.map(fakeEmbeddingVector),
      usage: { tokens: 3 },
      warnings: [],
    }),
  })

const ARGS = {
  organizationId: ORG,
  sourceIds: [SRC],
  query: 'quanto custa?',
  topK: 5,
  threshold: 0.4,
}
const warn = vi.fn()

beforeEach(() => {
  vi.mocked(resolveAiChain).mockReset()
  vi.mocked(resolveAiChain).mockResolvedValue({
    ok: true,
    organizationId: ORG,
    point: 'kb_search',
    moduleKey: 'ai_agent',
    allowanceUsdCents: 2000,
    steps: [openaiStep],
  })
  warn.mockReset()
})

describe('searchKnowledge', () => {
  it('pede ao banco com piso -1 e o modelo da família, e corta no limiar aqui', async () => {
    const { client, of } = fakeDb({ hits: [hit(0.9, 'a'), hit(0.45, 'b'), hit(0.3, 'c')] })
    const result = await searchKnowledge(client, ARGS, { embedModel })
    expect(result).toEqual({
      ok: true,
      results: [
        { chunkId: 'a', sourceId: SRC, sourceName: 'Preços', content: 'trecho a', similarity: 0.9 },
        {
          chunkId: 'b',
          sourceId: SRC,
          sourceName: 'Preços',
          content: 'trecho b',
          similarity: 0.45,
        },
      ],
    })
    const match = of('knowledge_match')[0]
    expect(match).toMatchObject({
      p_org: ORG,
      p_source_ids: [SRC],
      p_k: 5,
      p_floor: -1,
      p_model: 'text-embedding-3-small',
    })
    expect(match?.p_embedding).toBe(`[${fakeEmbeddingVector('quanto custa?').join(',')}]`)
  })

  it('grava a telemetria com o limiar do chamador (nunca o piso) e o melhor score mesmo abaixo dele', async () => {
    const { client, of } = fakeDb({ hits: [hit(0.3)] })
    await searchKnowledge(client, { ...ARGS, agentId: 'agente-1', jobId: 77 }, { embedModel })
    expect(of('knowledge_record_search')).toEqual([
      {
        p_org: ORG,
        p_agent: 'agente-1',
        p_job: 77,
        p_source_ids: [SRC],
        p_hits: 0,
        p_top_score: 0.3,
        p_threshold: 0.4,
      },
    ])
  })

  it('NaN do pgvector (vetor zerado) não contamina o top_score das linhas boas', async () => {
    const { client, of } = fakeDb({ hits: [hit(Number.NaN, 'n'), hit(0.8, 'b')] })
    const result = await searchKnowledge(client, ARGS, { embedModel })
    expect(result.ok && result.results.map((r) => r.chunkId)).toEqual(['b'])
    expect(of('knowledge_record_search')[0]?.p_top_score).toBe(0.8)
  })

  it('sem nenhum resultado finito, top_score vai nulo', async () => {
    const { client, of } = fakeDb({ hits: [hit(Number.NaN)] })
    await searchKnowledge(client, ARGS, { embedModel })
    expect(of('knowledge_record_search')[0]?.p_top_score).toBeNull()
  })

  it('telemetria que falha não derruba a busca: devolve os trechos e só avisa no log', async () => {
    const { client } = fakeDb({ hits: [hit(0.9)], recordFails: true })
    const result = await searchKnowledge(client, ARGS, { embedModel, warn })
    expect(result.ok && result.results).toHaveLength(1)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('sourceIds nulo busca em todos os materiais', async () => {
    const { client, of } = fakeDb({ hits: [hit(0.9)] })
    await searchKnowledge(client, { ...ARGS, sourceIds: null }, { embedModel })
    expect(of('knowledge_match')[0]?.p_source_ids).toBeNull()
  })

  it('lista de materiais vazia: no_knowledge_base, sem gastar embedding', async () => {
    const { client, of } = fakeDb()
    const result = await searchKnowledge(client, { ...ARGS, sourceIds: [] }, { embedModel })
    expect(result).toMatchObject({ ok: false, error: { code: 'no_knowledge_base' } })
    expect(of('ai_reserve')).toHaveLength(0)
  })

  it('clínica que nunca indexou nada (sem família gravada): no_knowledge_base', async () => {
    const { client, of } = fakeDb({ family: null })
    const result = await searchKnowledge(client, ARGS, { embedModel })
    expect(result).toMatchObject({ ok: false, error: { code: 'no_knowledge_base' } })
    expect(of('knowledge_match')).toHaveLength(0)
  })

  it('sem chave da família: knowledge_sem_chave, sem consultar o banco de trechos', async () => {
    vi.mocked(resolveAiChain).mockResolvedValue({ ok: false, reason: 'not_configured' })
    const { client, of } = fakeDb()
    const result = await searchKnowledge(client, ARGS, { embedModel })
    expect(result).toMatchObject({ ok: false, error: { code: 'knowledge_sem_chave' } })
    expect(of('knowledge_match')).toHaveLength(0)
  })

  it('erro do banco vira knowledge_unavailable, nunca exceção', async () => {
    const { client } = fakeDb()
    const broken = {
      ...client,
      rpc: async (name: string, args: Record<string, unknown>) =>
        name === 'knowledge_match'
          ? { data: null, error: { code: 'XX000' } }
          : (client as unknown as { rpc: (n: string, a: unknown) => unknown }).rpc(name, args),
    } as unknown as AppSupabaseClient
    const result = await searchKnowledge(broken, ARGS, { embedModel })
    expect(result).toMatchObject({ ok: false, error: { code: 'knowledge_unavailable' } })
  })
})
