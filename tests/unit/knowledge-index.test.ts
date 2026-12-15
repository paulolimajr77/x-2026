// buildKnowledgeIndex (2.12b). Porte de lib/agent-engine/agent/indice-de-conhecimento.test.ts do
// Deskcomm (c2b741e570): uma linha por material, corte em degraus SEMPRE declarado, cache em
// processo e medição com 50/200/1.000 documentos. Diferença: o resumo é o rótulo do tipo (o worker
// não lê os trechos), então os testes de FAQ e de primeiro trecho não vêm.
import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildKnowledgeIndex,
  CACHE_MAX_ENTRIES,
  CACHE_TTL_MS,
  clearKnowledgeIndexCache,
  countTokens,
  cutText,
  knowledgeIndexCacheSize,
  renderIndexWithinBudget,
  SHORT_SUMMARY_MAX_CHARS,
  summaryOf,
  type IndexEntry,
} from '@/lib/knowledge/index'
import { sourceRow, sourcesDb, type SourceRow } from './helpers/knowledge-db'

const ORG = 'aaaaaaaa-0000-4000-8000-000000000001'
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002'

const sources = (): SourceRow[] => [
  sourceRow({ id: 'a1', name: 'Horários de atendimento', kind: 'text', file_ext: 'txt' }),
  sourceRow({ id: 'b2', name: 'Política de troca', file_ext: 'pdf' }),
  sourceRow({ id: 'c3', name: 'Catálogo de produtos', file_ext: 'csv' }),
]

beforeEach(() => {
  clearKnowledgeIndexCache()
})

describe('índice — uma linha por material', () => {
  it('cada linha traz id, nome e resumo, e ensina o id do read_source', () => {
    const entries: IndexEntry[] = [
      { id: 'c3', name: 'Catálogo de produtos', summary: 'Planilha CSV' },
      { id: 'a1', name: 'Horários', summary: 'Texto colado' },
    ]
    const block = renderIndexWithinBudget(entries, 10_000)
    expect(block.split('\n').filter((l) => l.startsWith('- '))).toEqual([
      '- [c3] Catálogo de produtos — Planilha CSV',
      '- [a1] Horários — Texto colado',
    ])
    expect(block).toContain('read_source')
  })

  it('o resumo é o rótulo do tipo do material', () => {
    expect(summaryOf({ kind: 'text', fileExt: 'txt' })).toBe('Texto colado')
    expect(summaryOf({ kind: 'file', fileExt: 'pdf' })).toBe('Documento PDF')
    expect(summaryOf({ kind: 'file', fileExt: 'csv' })).toBe('Planilha CSV')
    expect(summaryOf({ kind: 'file', fileExt: 'md' })).toBe('Documento Markdown')
    expect(summaryOf({ kind: 'file', fileExt: 'txt' })).toBe('Documento de texto')
  })

  it('lista só materiais prontos, na ordem estável de nome', async () => {
    const rows = [
      ...sources(),
      sourceRow({ id: 'd4', name: 'Ainda indexando', status: 'indexing' }),
      sourceRow({ id: 'e5', name: 'Arquivado', status: 'archived' }),
    ]
    const { client } = sourcesDb(rows)
    const block = await buildKnowledgeIndex(client, ORG, null, 10_000)
    const lines = block.split('\n').filter((l) => l.startsWith('- '))
    expect(lines.map((l) => l.slice(0, 6))).toEqual(['- [c3]', '- [a1]', '- [b2]'])
    expect(block).not.toContain('Ainda indexando')
    expect(block).not.toContain('Arquivado')
  })

  it('só os materiais da lista do agente, e sempre da organização do turno', async () => {
    const { client, filters } = sourcesDb([
      ...sources(),
      sourceRow({ id: 'z9', name: 'Segredo de outra clínica', organization_id: OTHER }),
    ])
    const block = await buildKnowledgeIndex(client, ORG, ['a1', 'z9'], 10_000)
    expect(block).toContain('[a1]')
    expect(block).not.toContain('[b2]')
    expect(block).not.toContain('Segredo de outra clínica')
    expect(filters[0]).toMatchObject({
      organization_id: ORG,
      status: 'ready',
      in_ids: ['a1', 'z9'],
    })
  })

  it('sem material pronto, o bloco é vazio (ausência não custa token)', async () => {
    const { client } = sourcesDb(sources())
    expect(await buildKnowledgeIndex(client, ORG, [], 600)).toBe('')
    expect(await buildKnowledgeIndex(client, ORG, ['nao-existe'], 600)).toBe('')
    expect(await buildKnowledgeIndex(sourcesDb([]).client, ORG, null, 600)).toBe('')
  })

  it('falha do banco devolve bloco vazio em vez de derrubar o turno', async () => {
    const { client } = sourcesDb(sources(), { error: true })
    expect(await buildKnowledgeIndex(client, ORG, null, 600)).toBe('')
  })
})

describe('índice — corte DECLARADO, nunca silencioso', () => {
  const entries: IndexEntry[] = Array.from({ length: 12 }, (_, i) => ({
    id: `id-${String(i).padStart(2, '0')}`,
    name: `Material ${String(i).padStart(2, '0')}`,
    summary:
      'Um resumo razoavelmente longo para ocupar orçamento e forçar o corte em degraus, ' +
      'com detalhe suficiente para não caber tudo de uma vez no bloco do prompt.',
  }))
  const itemLines = (block: string) => block.split('\n').filter((l) => l.startsWith('- '))

  it('degrau 1: com orçamento folgado cabe tudo com resumo completo', () => {
    const block = renderIndexWithinBudget(entries, 100_000)
    expect(itemLines(block)).toHaveLength(12)
    expect(block).not.toContain('fora do índice')
  })

  it('degrau 2: orçamento apertado reduz o resumo antes de cortar material', () => {
    const full = renderIndexWithinBudget(entries, 100_000)
    const tight = renderIndexWithinBudget(entries, Math.floor(countTokens(full) * 0.6))
    const lines = itemLines(tight)
    expect(lines).toHaveLength(12)
    expect(tight).not.toContain('fora do índice')
    for (const entry of entries) {
      const line = lines.find((l) => l.includes(`[${entry.id}]`))!
      expect((line.split(' — ')[1] ?? '').length).toBeLessThanOrEqual(SHORT_SUMMARY_MAX_CHARS)
    }
  })

  it('degrau 3: sem espaço para o resumo, completa com id e nome e conta o que ficou fora', () => {
    const block = renderIndexWithinBudget(entries, 200)
    expect(block).toContain('só com id e nome')
    const byName = block.split('\n').filter((l) => /^- \[\S+\] [^—-]+$/.test(l)).length
    const withSummary = itemLines(block).filter((l) => l.includes(' — ')).length
    const left = Number(
      block
        .split('\n')
        .find((l) => l.startsWith('+'))
        ?.match(/^\+(\d+)/)?.[1] ?? 0,
    )
    expect(withSummary + byName + left).toBe(entries.length)
    expect(block).toContain('fora do índice — peça pelo nome')
    expect(block).toContain(`[${entries[0]!.id}]`)
  })

  it('orçamento mínimo: o AVISO sai sozinho, sem esconder que o acervo existe', () => {
    expect(renderIndexWithinBudget(entries, 5)).toBe(
      '+12 materiais fora do índice — peça pelo nome.',
    )
  })

  it('cutText declara o corte com reticências', () => {
    expect(cutText('a'.repeat(200), 20)).toHaveLength(20)
    expect(cutText('a'.repeat(200), 20).endsWith('…')).toBe(true)
    expect(cutText('  curto \n demais  ', 50)).toBe('curto demais')
  })
})

describe('índice — cache em processo', () => {
  it('dentro do TTL e com o mesmo updated_at serve o bloco guardado', async () => {
    const rows = sources()
    const { client } = sourcesDb(rows)
    const first = await buildKnowledgeIndex(client, ORG, ['a1'], 600)
    rows[0] = { ...rows[0]!, name: 'Nome novo sem mudar o updated_at' }
    expect(await buildKnowledgeIndex(client, ORG, ['a1'], 600)).toBe(first)
  })

  it('o TTL expira e refaz a montagem', async () => {
    const rows = sources()
    const { client } = sourcesDb(rows)
    let now = 1_000_000
    const deps = { now: () => now }
    await buildKnowledgeIndex(client, ORG, ['a1'], 600, deps)
    rows[0] = { ...rows[0]!, name: 'Nome novo' }
    now += CACHE_TTL_MS - 1
    expect(await buildKnowledgeIndex(client, ORG, ['a1'], 600, deps)).not.toContain('Nome novo')
    now += 1
    expect(await buildKnowledgeIndex(client, ORG, ['a1'], 600, deps)).toContain('Nome novo')
  })

  it('updated_at novo invalida (editar o material não espera o TTL)', async () => {
    const rows = sources()
    const { client } = sourcesDb(rows)
    await buildKnowledgeIndex(client, ORG, ['a1'], 600)
    rows[0] = { ...rows[0]!, name: 'Horários novos', updated_at: '2026-12-16T09:00:00.000Z' }
    expect(await buildKnowledgeIndex(client, ORG, ['a1'], 600)).toContain('Horários novos')
  })

  it('lista de materiais diferente, ordem diferente e orçamento diferente: a chave muda só quando devia', async () => {
    const { client } = sourcesDb(sources())
    const one = await buildKnowledgeIndex(client, ORG, ['a1'], 600)
    const two = await buildKnowledgeIndex(client, ORG, ['a1', 'b2'], 600)
    expect(two).not.toBe(one)
    expect(await buildKnowledgeIndex(client, ORG, ['b2', 'a1'], 600)).toBe(two)
    const big = await buildKnowledgeIndex(client, ORG, ['a1', 'b2'], 10_000)
    const small = await buildKnowledgeIndex(client, ORG, ['a1', 'b2'], 5)
    expect(small).not.toBe(big)
    expect(small).toContain('fora do índice')
  })

  it('a organização entra na chave: outra clínica com o mesmo id não recebe o bloco da primeira', async () => {
    const rows = [
      sourceRow({ id: 'a1', name: 'Da clínica A' }),
      sourceRow({ id: 'a1', name: 'Da clínica B', organization_id: OTHER }),
    ]
    const { client } = sourcesDb(rows)
    expect(await buildKnowledgeIndex(client, ORG, null, 600)).toContain('Da clínica A')
    expect(await buildKnowledgeIndex(client, OTHER, null, 600)).toContain('Da clínica B')
  })

  it('o cache tem teto: nunca cresce sem limite', async () => {
    const { client } = sourcesDb(sources())
    for (let i = 0; i < CACHE_MAX_ENTRIES + 5; i += 1) {
      await buildKnowledgeIndex(client, ORG, ['a1'], 600 + i)
    }
    expect(knowledgeIndexCacheSize()).toBeLessThanOrEqual(CACHE_MAX_ENTRIES)
  })
})

describe('índice — medição 50 / 200 / 1.000 documentos', () => {
  const corpus = (n: number): IndexEntry[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      name: `Documento ${String(i).padStart(4, '0')} da empresa`,
      summary: 'Pergunta frequente que resume o material em uma linha de texto.',
    }))

  it('respeita o orçamento padrão (600) e conta o que ficou fora', () => {
    for (const n of [50, 200, 1000]) {
      const entries = corpus(n)
      const natural = renderIndexWithinBudget(entries, 10_000_000)
      const block = renderIndexWithinBudget(entries, 600)
      const full = block.split('\n').filter((l) => l.startsWith('- ') && l.includes(' — ')).length
      const byName = block.split('\n').filter((l) => /^- \[\S+\] [^—-]+$/.test(l)).length
      const left = Number(
        block
          .split('\n')
          .find((l) => l.startsWith('+'))
          ?.match(/^\+(\d+)/)?.[1] ?? 0,
      )
      expect(countTokens(block)).toBeLessThanOrEqual(600)
      expect(full + byName + left).toBe(n)
      expect(countTokens(natural)).toBeGreaterThan(600)
    }
  })
})
