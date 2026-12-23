// Conhecimento no turno (2.12e): a configuração da versão publicada vira a decisão única do turno
// (`planKnowledgeForTurn`) e as duas ferramentas. A clínica e as fontes vêm do job e do agente,
// nunca do argumento do modelo. Material é dado, não instrução (injeção de prompt pelo texto).
import { tool, type ToolSet } from '@/lib/ai/turn-tool'
import { z } from 'zod'
import {
  applyKnowledgeGate,
  parseKnowledgeMode,
  planKnowledgeForTurn,
  type KnowledgeScope,
  type KnowledgeTurnContext,
} from '@/lib/knowledge/mode'
import {
  blocoDaConsultaAntesDeResponder,
  CONSULTA_MINIMA,
  deveConsultarAntesDeResponder,
} from '@/lib/knowledge/consulta-obrigatoria'
import type { SearchKnowledgeResult } from '@/lib/knowledge/search'
import type { AgentCandidate, Citation, TurnDeps } from './contract'
import { turnTexts } from './prompt'
import { SEARCH_THRESHOLD } from '@/lib/knowledge/search-test'
import type { Outcome, Run } from './tools'

/** Régua do Deskcomm (`ORCAMENTO_PADRAO_DO_INDICE`) e `ragTopK` padrão. */
export const KNOWLEDGE_INDEX_BUDGET_TOKENS = 600
const SEARCH_TOP_K = 5
const QUERY_MAX_CHARS = 1000
/** O traço guarda até 16 KB: com folga, 8 trechos de 500 caracteres e no máximo 12 KB juntos. */
const MAX_CITATIONS = 8
const CITATION_TEXT_CHARS = 500
const CITATIONS_MAX_BYTES = 12_000

/** Corta por caractere (nunca no meio de um emoji): meio par faz o Postgres recusar o JSON. */
export const clip = (text: string, max: number) =>
  Array.from(text.toWellFormed()).slice(0, max).join('')

/** Fontes para a tela (cortadas) e evidência para as travas (inteira: a ressalva do fim conta). */
export function citeInto(
  state: { citations: Citation[]; evidence: Citation[] },
  found: Citation[],
): void {
  addCitations(state.citations, found)
  state.evidence.push(...found)
}

/** Soma as fontes novas à lista do turno: sem repetir e no teto (as primeiras valem mais). */
export function addCitations(list: Citation[], found: Citation[]): void {
  for (const item of found) {
    if (list.length >= MAX_CITATIONS) return
    const next = {
      ...item,
      material: clip(item.material, 120),
      text: clip(item.text, CITATION_TEXT_CHARS),
    }
    if (
      !next.text.trim() ||
      list.some((c) => c.material === next.material && c.text === next.text)
    ) {
      continue
    }
    if (Buffer.byteLength(JSON.stringify([...list, next])) > CITATIONS_MAX_BYTES) continue
    list.push(next)
  }
}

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

/** A mesma busca (fontes, limiar, teto) para a ferramenta do modelo e para a consulta do código. */
function searchInput(
  input: { jobId: number; organizationId: string; agent: AgentCandidate },
  query: string,
) {
  const { agent } = input
  const threshold = agent.config.knowledge_threshold
  return {
    organizationId: input.organizationId,
    sourceIds: sourcesOf(knowledgeOf(agent)),
    query: query.trim().slice(0, QUERY_MAX_CHARS),
    topK: SEARCH_TOP_K,
    threshold: Number.isFinite(threshold) ? threshold : SEARCH_THRESHOLD,
    jobId: input.jobId,
    agentId: agent.agentId,
  }
}

const citationsOfHits = (
  results: { sourceName: string; content: string; similarity: number }[],
): Citation[] =>
  results.map((hit) => ({
    material: hit.sourceName,
    text: hit.content,
    similarity: hit.similarity,
  }))

/**
 * Consulta obrigatória (2.13 P8): com a chave do agente ligada, o código busca antes do modelo e
 * devolve o bloco do prompt; o que veio entra nas citações (fontes da resposta e lastro de preço).
 * Vazio = o turno segue como sempre.
 */
export async function consultBeforeAnswering(input: {
  deps: TurnDeps
  jobId: number
  organizationId: string
  agent: AgentCandidate
  question: string
  cite: (found: Citation[]) => void
}): Promise<string> {
  const { agent, question } = input
  const plano = planKnowledgeForTurn(knowledgeOf(agent))
  if (!deveConsultarAntesDeResponder({ required: agent.config.knowledge_required, plano }))
    return ''
  if (question.trim().length < CONSULTA_MINIMA) return ''
  const search = searchInput(input, question)
  const found: SearchKnowledgeResult = await input.deps.turnKnowledge
    .search(search)
    .catch(() => ({ ok: false, error: { code: 'knowledge_unavailable', message: '' } }))
  if (found.ok) input.cite(citationsOfHits(found.results))
  return blocoDaConsultaAntesDeResponder(found)
}

/** Monta as duas ferramentas e remove a que o plano do turno não quer. */
export function knowledgeTools(input: {
  deps: TurnDeps
  jobId: number
  organizationId: string
  agent: AgentCandidate
  locale: string
  run: Run
  cite: (found: Citation[]) => void
}): { tools: ToolSet } {
  const { deps, agent, run, cite } = input
  const ctx = knowledgeOf(agent)
  const t = turnTexts(input.locale)
  const sources = sourcesOf(ctx)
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
            const found = await deps.turnKnowledge.search(searchInput(input, text))
            if (!found.ok) return found
            cite(citationsOfHits(found.results))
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
          if (out.ok) cite([{ material: out.name, text: out.content }])
          return out.ok ? { ...out, dataNote: t.knowledgeData } : out
        }),
    }),
  }
  applyKnowledgeGate(tools, ctx)
  return { tools }
}
