// Porte de lib/agent-engine/agent/modo-de-conhecimento.test.ts do Deskcomm (c2b741e570): o modo
// "busca" é o turno de sempre; "direct" troca a busca por índice + leitura, sem as duas juntas.
// Diferença: o escopo (off|all|selected) do Clinic-AI substitui "lista vazia + ponteiro legado".
import { describe, expect, it } from 'vitest'
import {
  applyKnowledgeGate,
  DEFAULT_KNOWLEDGE_MODE,
  parseKnowledgeMode,
  planKnowledgeForTurn,
} from '@/lib/knowledge/mode'

const IDS = ['11111111-1111-4111-8111-111111111111']

function tools() {
  return { search_knowledge: {}, read_source: {}, send_message: {} } as Record<string, unknown>
}

describe('leitura do modo', () => {
  it('ausente, nulo ou fora do vocabulário cai em search', () => {
    expect(DEFAULT_KNOWLEDGE_MODE).toBe('search')
    expect(parseKnowledgeMode(undefined)).toBe('search')
    expect(parseKnowledgeMode(null)).toBe('search')
    expect(parseKnowledgeMode('DIRECT')).toBe('search')
    expect(parseKnowledgeMode(42)).toBe('search')
    expect(parseKnowledgeMode('direct')).toBe('direct')
  })
})

describe('search é o turno de sempre', () => {
  it('escopo "selected" com materiais monta só a busca', () => {
    const t = tools()
    applyKnowledgeGate(t, { mode: 'search', scope: 'selected', sourceIds: IDS })
    expect(Object.keys(t)).toEqual(['search_knowledge', 'send_message'])
  })

  it('escopo "all" monta a busca sem precisar de ids', () => {
    expect(planKnowledgeForTurn({ mode: 'search', scope: 'all', sourceIds: [] })).toEqual({
      mode: 'search',
      injectIndex: false,
      mountRead: false,
      mountSearch: true,
    })
  })

  it('escopo desligado remove tudo (o gate de sempre)', () => {
    const t = tools()
    applyKnowledgeGate(t, { mode: 'search', scope: 'off', sourceIds: IDS })
    expect(t.search_knowledge).toBeUndefined()
    expect(t.read_source).toBeUndefined()
    expect(t.send_message).toBeDefined()
  })

  it('"selected" sem nenhum material escolhido não monta nada', () => {
    const plan = planKnowledgeForTurn({ mode: 'search', scope: 'selected', sourceIds: [] })
    expect(plan).toEqual({
      mode: 'search',
      injectIndex: false,
      mountRead: false,
      mountSearch: false,
    })
  })
})

describe('direct: índice + leitura, sem busca', () => {
  it('injeta o índice, monta a leitura e NÃO monta a busca', () => {
    expect(planKnowledgeForTurn({ mode: 'direct', scope: 'selected', sourceIds: IDS })).toEqual({
      mode: 'direct',
      injectIndex: true,
      mountRead: true,
      mountSearch: false,
    })
    const t = tools()
    applyKnowledgeGate(t, { mode: 'direct', scope: 'all', sourceIds: [] })
    expect(Object.keys(t)).toEqual(['read_source', 'send_message'])
  })

  it('"selected" sem materiais não tem ids para citar: não monta nada', () => {
    expect(planKnowledgeForTurn({ mode: 'direct', scope: 'selected', sourceIds: [] })).toEqual({
      mode: 'direct',
      injectIndex: false,
      mountRead: false,
      mountSearch: false,
    })
  })

  it('escopo desligado vence o modo', () => {
    const plan = planKnowledgeForTurn({ mode: 'direct', scope: 'off', sourceIds: IDS })
    expect(plan.injectIndex || plan.mountRead || plan.mountSearch).toBe(false)
  })
})
