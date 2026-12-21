// Conhecimento no turno (2.12e): a configuração da versão publicada vira a decisão única do turno
// (`planKnowledgeForTurn`) e as duas ferramentas. A clínica e as fontes vêm do job e do agente,
// nunca do argumento do modelo. Material é dado, não instrução (injeção de prompt pelo texto).
import { tool, type ToolSet } from '@/lib/ai/turn-tool'
import { z } from 'zod'
import {
  applyKnowledgeGate,
  parseKnowledgeMode,
  planKnowledgeForTurn,
  type KnowledgePlan,
  type KnowledgeScope,
  type KnowledgeTurnContext,
} from '@/lib/knowledge/mode'
import type { AgentCandidate, TurnDeps } from './contract'
import { turnTexts } from './prompt'
import type { Outcome, Run } from './tools'

/** Régua do Deskcomm (`ORCAMENTO_PADRAO_DO_INDICE`) e `ragTopK` padrão. */
export const KNOWLEDGE_INDEX_BUDGET_TOKENS = 600
const SEARCH_TOP_K = 5
const DEFAULT_THRESHOLD = 0.4
const QUERY_MAX_CHARS = 1000

const SCOPES: readonly KnowledgeScope[] = ['off', 'all', 'selected']

/** Lê a versão publicada; valor fora do vocabulário cai no mais fechado ("off"). */
export function knowledgeOf(agent: AgentCandidate): KnowledgeTurnContext {
  const { knowledge_scope: scope, knowledge_source_ids: ids, knowledge_mode: mode } = agent.config
  return {
    mode: parseKnowledgeMode(mode),
    scope: SCOPES.includes(scope) ? scope : 'off',
    sourceIds: Array.isArray(ids) ? ids : [],
  }
}

/** Fontes que o agente lê: nulo = todos os materiais da clínica. */
export const sourcesOf = (ctx: KnowledgeTurnContext): string[] | null =>
  ctx.scope === 'all' ? null : [...ctx.sourceIds]

/** Monta as duas ferramentas e remove a que o plano do turno não quer. */
export function knowledgeTools(input: {
  deps: TurnDeps
  jobId: number
  organizationId: string
  agent: AgentCandidate
  locale: string
  run: Run
}): { tools: ToolSet; plan: KnowledgePlan } {
  const { deps, jobId, agent, run } = input
  const ctx = knowledgeOf(agent)
  const plan = planKnowledgeForTurn(ctx)
  const t = turnTexts(input.locale)
  const sources = sourcesOf(ctx)
  const threshold = Number.isFinite(agent.config.knowledge_threshold)
    ? agent.config.knowledge_threshold
    : DEFAULT_THRESHOLD
  // A mesma pergunta duas vezes no turno gasta um embedding só.
  const seen = new Map<string, Promise<Outcome>>()

  const tools: ToolSet = {
    search_knowledge: tool({
      description: t.searchKnowledgeTool,
      inputSchema: z.object({ query: z.string() }),
      execute: ({ query }) => {
        const text = String(query ?? '')
          .trim()
          .slice(0, QUERY_MAX_CHARS)
        const key = text.toLowerCase()
        const done =
          seen.get(key) ??
          run('search_knowledge', async () => {
            if (!text) return { ok: false, error: { code: 'empty_query', message: t.emptyQuery } }
            const found = await deps.turnKnowledge.search({
              organizationId: input.organizationId,
              sourceIds: sources,
              query: text,
              topK: SEARCH_TOP_K,
              threshold,
              jobId,
              agentId: agent.agentId,
            })
            if (!found.ok) return found
            // Sem id interno: nenhuma ferramenta os aceita de volta.
            return {
              ok: true,
              dataNote: t.knowledgeData,
              results: found.results.map((hit) => ({
                material: hit.sourceName,
                text: hit.content,
                similarity: hit.similarity,
              })),
            }
          })
        if (text && !seen.has(key)) {
          seen.set(key, done)
          // Falha não fica guardada: a próxima tentativa busca de novo.
          void done.then((r) => r.ok || seen.delete(key))
        }
        return done
      },
    }),
    read_source: tool({
      description: t.readSourceTool,
      inputSchema: z.object({ source_id: z.string() }),
      execute: ({ source_id: sourceId }) =>
        run('read_source', async () => {
          const out = await deps.turnKnowledge.read({
            organizationId: input.organizationId,
            sourceId: String(sourceId ?? ''),
            allowedIds: sources,
          })
          return out.ok ? { ...out, dataNote: t.knowledgeData } : out
        }),
    }),
  }
  applyKnowledgeGate(tools, ctx)
  return { tools, plan }
}
