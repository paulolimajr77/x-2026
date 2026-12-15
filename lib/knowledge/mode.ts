// Porte de lib/agent-engine/agent/modo-de-conhecimento.ts do Deskcomm. Decide, num lugar só, quais
// ferramentas de conhecimento o turno monta: "search" busca por significado; "direct" injeta o
// índice dos materiais e deixa o modelo ler pelo nome, sem embedding (nunca as duas juntas).
// Diferença: o Clinic-AI tem escopo (off|all|selected) no lugar de "lista + ponteiro legado".
export type KnowledgeMode = 'search' | 'direct'
export type KnowledgeScope = 'off' | 'all' | 'selected'

export const DEFAULT_KNOWLEDGE_MODE: KnowledgeMode = 'search'

export type KnowledgeTurnContext = {
  mode: KnowledgeMode
  scope: KnowledgeScope
  sourceIds: readonly string[]
}

export type KnowledgePlan = {
  mode: KnowledgeMode
  injectIndex: boolean
  mountRead: boolean
  mountSearch: boolean
}

/** Valor ausente ou fora do vocabulário cai em "search", nunca no modo novo por acidente. */
export function parseKnowledgeMode(raw: unknown): KnowledgeMode {
  return raw === 'direct' ? 'direct' : DEFAULT_KNOWLEDGE_MODE
}

export function planKnowledgeForTurn(ctx: KnowledgeTurnContext): KnowledgePlan {
  const none = { mode: ctx.mode, injectIndex: false, mountRead: false, mountSearch: false }
  // Desligado, ou "só alguns" sem nenhum escolhido: não há o que citar, então nenhuma ferramenta
  // (uma ferramenta que só sabe dizer "não tenho base" gasta contexto e piora a escolha do modelo).
  if (ctx.scope === 'off') return none
  if (ctx.scope === 'selected' && ctx.sourceIds.length === 0) return none
  if (ctx.mode === 'direct') {
    return { mode: 'direct', injectIndex: true, mountRead: true, mountSearch: false }
  }
  return { mode: 'search', injectIndex: false, mountRead: false, mountSearch: true }
}

/** O turno monta as duas ferramentas e este gate remove a que não cabe. */
export function applyKnowledgeGate(tools: object, ctx: KnowledgeTurnContext): void {
  const target = tools as Record<string, unknown>
  const plan = planKnowledgeForTurn(ctx)
  if (!plan.mountSearch) delete target.search_knowledge
  if (!plan.mountRead) delete target.read_source
}
