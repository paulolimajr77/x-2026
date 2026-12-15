// SÓ SERVIDOR. Busca por significado nos materiais da clínica. Porte de
// lib/agent-engine/agent/search-knowledge.ts do Deskcomm (c2b741e570). Erros viram ensino ao modelo
// (`{ ok: false, error }`), nunca exceção: uma exceção mataria o turno e o assistente emudeceria.
// Diferença: sem o ponteiro legado de versão (só existem materiais) e a família do embedding é a
// gravada na clínica.
import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { embedText, type EmbedDeps } from '@/lib/ai/embed'
import { resolveFamily } from './embedding-key'

export type KnowledgeHit = {
  chunkId: string
  sourceId: string
  sourceName: string
  content: string
  similarity: number
}

export type SearchKnowledgeResult =
  { ok: true; results: KnowledgeHit[] } | { ok: false; error: { code: string; message: string } }

/** Piso real da similaridade de cosseno: `1 - distância`, com distância em [0, 2]. */
const SIMILARITY_FLOOR = -1

const fail = (code: string, message: string): SearchKnowledgeResult => ({
  ok: false,
  error: { code, message },
})

export async function searchKnowledge(
  db: AppSupabaseClient,
  args: {
    /** Vem do agente ou da linha do job, nunca de texto recebido. */
    organizationId: string
    /** Materiais que o agente pode ler; nulo = todos da clínica. Vazio = nenhum. */
    sourceIds: string[] | null
    query: string
    topK: number
    threshold: number
    /** Só para a telemetria. */
    jobId?: number | null
    agentId?: string | null
  },
  deps: EmbedDeps & { warn?: (message: string, detail: Record<string, unknown>) => void } = {},
): Promise<SearchKnowledgeResult> {
  if (args.sourceIds !== null && args.sourceIds.length === 0) {
    return fail(
      'no_knowledge_base',
      'este agente não tem material de consulta habilitado — responda com o que você já sabe e não invente fatos.',
    )
  }
  try {
    const family = await resolveFamily(db, args.organizationId, 'kb_search')
    if (!family.ok) {
      // Sem família gravada, nada foi indexado ainda.
      if (family.reason === 'unpinned') {
        return fail(
          'no_knowledge_base',
          'a empresa ainda não tem material de consulta pronto — responda com o que você já sabe e não invente fatos.',
        )
      }
      return noKey()
    }
    const embedded = await embedText(
      db,
      {
        organizationId: args.organizationId,
        family: family.family,
        text: args.query,
        purpose: 'kb_search',
      },
      deps,
    )
    if (!embedded.ok) {
      return embedded.reason === 'no_key' || embedded.reason === 'module_off'
        ? noKey()
        : unavailable()
    }

    // Pedimos ao banco SEM limiar (piso da similaridade) e cortamos aqui: o conjunto entregue ao
    // modelo é o mesmo, e ganhamos o `top_score`, a nota do melhor candidato mesmo quando ela não
    // passa. Sem isso, "a base não tem essa informação" e "o corte está apertado demais" são
    // indistinguíveis, e os consertos são opostos.
    const matched = await db.rpc('knowledge_match', {
      p_org: args.organizationId,
      p_source_ids: args.sourceIds,
      p_embedding: `[${embedded.embedding.join(',')}]`,
      p_k: args.topK,
      p_floor: SIMILARITY_FLOOR,
      p_model: embedded.model,
    })
    if (matched.error) throw new Error(`knowledge_match falhou: ${matched.error.code}`)
    const rows = matched.data
    const results = rows
      .filter((row) => row.similarity >= args.threshold)
      .map((row) => ({
        chunkId: row.chunk_id,
        sourceId: row.source_id,
        sourceName: row.source_name,
        content: row.content,
        similarity: row.similarity,
      }))
    // O NaN que o pgvector devolve para vetor zerado contaminaria o Math.max e anularia o score das
    // linhas boas; `numeric` aceitaria 'NaN' e envenenaria a coluna, então sem finito vai nulo.
    const best = Math.max(...rows.map((row) => row.similarity).filter(Number.isFinite))

    // Perder telemetria é infinitamente melhor que perder a resposta ao paciente. O limiar gravado
    // é o do chamador, nunca o piso (gravar -1 faria toda busca parecer acima do limiar).
    try {
      const recorded = await db.rpc('knowledge_record_search', {
        p_org: args.organizationId,
        p_agent: args.agentId ?? null,
        p_job: args.jobId ?? null,
        p_source_ids: args.sourceIds,
        p_hits: results.length,
        p_top_score: Number.isFinite(best) ? best : null,
        p_threshold: args.threshold,
      })
      if (recorded.error) throw new Error(recorded.error.code)
    } catch (error) {
      deps.warn?.('busca de conhecimento não registrada', {
        error: (error instanceof Error ? error.message : String(error)).slice(0, 120),
      })
    }
    return { ok: true, results }
  } catch {
    return unavailable()
  }
}

// Falta de chave é ESTADO da clínica: "a base caiu" mandaria procurar um incidente que não existe.
const noKey = () =>
  fail(
    'knowledge_sem_chave',
    'a consulta ao material da empresa está desligada por falta de chave de IA — responda com o que você já sabe e não invente fatos.',
  )

const unavailable = () =>
  fail(
    'knowledge_unavailable',
    'a base de conhecimento está indisponível agora — responda com o que você já sabe e não invente fatos.',
  )
