// Indexador (2.12b): da linha do material aos vetores. Porte de workers/rag-indexer.ts e dos testes
// rag-indexer-pula-o-que-nao-mudou e rag-indexer-grava-a-causa-da-extracao do Deskcomm (c2b741e570).
// O banco é um modelo em memória das funções da 2.12a (versão em construção, contagem de trechos,
// arquivo trocado no meio), para provar o que importa: "Pronto" só depois de TODOS os trechos e a
// versão anterior viva quando algo falha.
import { describe, expect, it, vi } from 'vitest'
import { fakeEmbeddingVector } from '@/lib/ai/fake-model'
import { EMBEDDING_MODELS, type EmbeddingFamily } from '@/lib/knowledge/embedding-key'
import type { EmbedResult } from '@/lib/ai/embed'
import {
  CHUNKS_PER_BATCH,
  indexSource,
  sourceHash,
  type IndexerDeps,
  type KnowledgeIndexDb,
  type SourceToIndex,
} from '@/lib/knowledge/indexer'
import { downloadKnowledgeFile } from '@/lib/knowledge/storage'
import { makePdf } from './helpers/pdf'

const ORG = 'aaaaaaaa-0000-4000-8000-000000000001'
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002'
const SRC = '11111111-1111-4111-8111-111111111111'
const FILE = '22222222-2222-4222-8222-222222222222'
const bytes = (text: string) => new TextEncoder().encode(text)

type DbState = {
  source: (SourceToIndex & { organizationId: string }) | null
  version: { id: string; status: 'building'; chunks: number } | null
  calls: string[]
  /** O arquivo muda enquanto a indexação roda. */
  changeBlobAfterBegin?: string
}

/** Modelo em memória das funções do banco da 2.12a. */
function fakeDb(source: DbState['source']): { db: KnowledgeIndexDb; state: DbState } {
  const state: DbState = { source, version: null, calls: [] }
  const db: KnowledgeIndexDb = {
    async loadSource(org, id) {
      state.calls.push('load')
      const s = state.source
      return s && s.organizationId === org && s.id === id ? s : null
    },
    async beginVersion(org, id) {
      state.calls.push('begin')
      expect(org).toBe(ORG)
      state.version = { id: 'versao-nova', status: 'building', chunks: 0 }
      if (state.source) state.source = { ...state.source, status: 'indexing' }
      if (state.changeBlobAfterBegin && state.source) {
        state.source = { ...state.source, blobPath: state.changeBlobAfterBegin }
      }
      void id
      return state.version.id
    },
    async insertChunks(_org, _version, chunks) {
      state.calls.push(`insert:${chunks.length}`)
      for (const chunk of chunks) expect(chunk.embedding).toHaveLength(1536)
      if (state.version) state.version.chunks += chunks.length
      return chunks.length
    },
    async finishVersion(_org, _version, expected, hash, blobPath) {
      state.calls.push(`finish:${expected}`)
      expect(state.version?.chunks).toBe(expected)
      if (state.source?.blobPath !== blobPath) {
        state.version = null
        return false
      }
      state.source = {
        ...state.source!,
        status: 'ready',
        contentHash: hash,
        activeVersionId: 'versao-nova',
      }
      state.version = null
      return true
    },
    async markSource(_org, _id, status, errorCode, retryIn) {
      state.calls.push(`mark:${status}:${errorCode ?? ''}:${retryIn ?? ''}`)
      state.version = null
      if (state.source) state.source = { ...state.source, status }
    },
  }
  return { db, state }
}

function source(partial: Partial<SourceToIndex> = {}): DbState['source'] {
  return {
    organizationId: ORG,
    id: SRC,
    status: 'pending',
    archived: false,
    blobPath: `${ORG}/${FILE}.md`,
    fileExt: 'md',
    contentHash: null,
    activeVersionId: null,
    ...partial,
  }
}

function deps(over: Partial<IndexerDeps> = {}, files: Record<string, Uint8Array> = {}) {
  const embedCalls: { size: number; family: EmbeddingFamily }[] = []
  const defaults: IndexerDeps = {
    db: fakeDb(source()).db,
    resolveFamily: vi.fn(async () => ({ ok: true as const, family: 'openai' as const })),
    embed: vi.fn(async (texts: string[], family: EmbeddingFamily): Promise<EmbedResult> => {
      embedCalls.push({ size: texts.length, family })
      return {
        ok: true,
        embeddings: texts.map(fakeEmbeddingVector),
        model: EMBEDDING_MODELS[family],
      }
    }),
    // O download de verdade, com um Storage falso: prova a conferência do caminho.
    download: (org, path) =>
      downloadKnowledgeFile(org, path, {
        env: { STORAGE_URL: 'http://storage:5000', SUPABASE_SERVICE_ROLE_KEY: 'k' },
        fetchImpl: async (url) => {
          const key = String(url).split('/object/knowledge/')[1] ?? ''
          const body = files[key]
          return body ? new Response(Uint8Array.from(body)) : new Response('{}', { status: 404 })
        },
      }),
    warn: vi.fn(),
  }
  return { ...defaults, ...over, embedCalls }
}

const ARGS = { organizationId: ORG, sourceId: SRC }
const FILE_PATH = `${ORG}/${FILE}.md`

describe('indexSource — caminho feliz', () => {
  it('lê o arquivo, divide, gera os vetores e só então marca pronto, com o hash do conteúdo', async () => {
    const { db, state } = fakeDb(source())
    const d = deps(
      { db },
      { [FILE_PATH]: bytes('# Preços\n\nLimpeza custa 80 euros.\n\nClareamento custa 300.') },
    )
    const result = await indexSource(d, ARGS)
    const n = result.outcome === 'ready' ? result.chunks : 0
    expect(n).toBeGreaterThan(0)
    expect(state.calls).toEqual(['load', 'begin', `insert:${n}`, `finish:${n}`])
    expect(state.source?.status).toBe('ready')
    expect(state.source?.contentHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('lote com mais de 100 trechos: todos entram, em lotes, e a contagem inteira vai ao finish', async () => {
    const { db, state } = fakeDb(source())
    const text = Array.from(
      { length: 130 },
      (_, i) => `Parágrafo ${i}: ${'palavra '.repeat(180)}`,
    ).join('\n\n')
    const d = deps({ db }, { [FILE_PATH]: bytes(text) })
    const result = await indexSource(d, ARGS)
    expect(result.outcome).toBe('ready')
    const total = result.outcome === 'ready' ? result.chunks : 0
    expect(total).toBeGreaterThan(CHUNKS_PER_BATCH)
    expect(d.embedCalls.length).toBeGreaterThan(1)
    expect(d.embedCalls.every((c) => c.size <= CHUNKS_PER_BATCH)).toBe(true)
    expect(state.calls.at(-1)).toBe(`finish:${total}`)
    expect(state.calls.filter((c) => c.startsWith('insert')).length).toBe(d.embedCalls.length)
  })

  it('o hash inclui o modelo: mesmo texto em outra família é outro hash', () => {
    expect(sourceHash(['a'], 'text-embedding-3-small')).not.toBe(
      sourceHash(['a'], 'gemini-embedding-001'),
    )
    expect(sourceHash(['a'], 'm')).toBe(sourceHash(['a'], 'm'))
  })
})

describe('indexSource — pula o que não mudou', () => {
  const text = 'Conteúdo estável do material.'
  const hash = sourceHash([text], EMBEDDING_MODELS.openai)

  it('pronto, mesmo conteúdo e mesmo modelo: não chama o provedor nem abre versão', async () => {
    const { db, state } = fakeDb(
      source({ status: 'ready', contentHash: hash, activeVersionId: 'v1' }),
    )
    const d = deps({ db }, { [FILE_PATH]: bytes(text) })
    expect(await indexSource(d, ARGS)).toMatchObject({ outcome: 'skipped' })
    expect(d.embedCalls).toHaveLength(0)
    expect(state.calls).toEqual(['load'])
  })

  it('conteúdo mudou: reindexa', async () => {
    const { db } = fakeDb(source({ status: 'ready', contentHash: hash, activeVersionId: 'v1' }))
    const d = deps({ db }, { [FILE_PATH]: bytes(`${text} Mais uma frase.`) })
    expect((await indexSource(d, ARGS)).outcome).toBe('ready')
  })

  it('família diferente da usada na versão ativa: reindexa (a troca refaz a base)', async () => {
    const { db } = fakeDb(source({ status: 'ready', contentHash: hash, activeVersionId: 'v1' }))
    const d = deps(
      { db, resolveFamily: vi.fn(async () => ({ ok: true as const, family: 'google' as const })) },
      { [FILE_PATH]: bytes(text) },
    )
    expect((await indexSource(d, ARGS)).outcome).toBe('ready')
    expect(d.embedCalls[0]?.family).toBe('google')
  })

  it.each(['pending', 'failed', 'no_key'] as const)(
    'status %s com hash igual reindexa de verdade',
    async (status) => {
      const { db } = fakeDb(source({ status, contentHash: hash, activeVersionId: 'v1' }))
      const d = deps({ db }, { [FILE_PATH]: bytes(text) })
      expect((await indexSource(d, ARGS)).outcome).toBe('ready')
    },
  )

  it('pronto e sem versão ativa reindexa', async () => {
    const { db } = fakeDb(source({ status: 'ready', contentHash: hash, activeVersionId: null }))
    const d = deps({ db }, { [FILE_PATH]: bytes(text) })
    expect((await indexSource(d, ARGS)).outcome).toBe('ready')
  })
})

describe('indexSource — chave e família', () => {
  it('sem chave: no_key e volta em 1 hora, nunca pronto', async () => {
    const { db, state } = fakeDb(source())
    const d = deps(
      { db, resolveFamily: vi.fn(async () => ({ ok: false as const, reason: 'no_key' as const })) },
      { [FILE_PATH]: bytes('texto') },
    )
    expect(await indexSource(d, ARGS)).toMatchObject({ outcome: 'no_key' })
    expect(state.calls).toEqual(['load', 'mark:no_key:no_key:1 hour'])
    expect(d.embedCalls).toHaveLength(0)
  })

  it('família fixada não troca: só há chave da outra família, o embed responde no_key e nada é gravado', async () => {
    const { db, state } = fakeDb(source())
    const d = deps(
      { db, embed: vi.fn(async () => ({ ok: false as const, reason: 'no_key' as const })) },
      { [FILE_PATH]: bytes('texto') },
    )
    expect(await indexSource(d, ARGS)).toMatchObject({ outcome: 'no_key' })
    expect(state.calls).toEqual(['load', 'begin', 'mark:no_key:no_key:1 hour'])
    expect(state.source?.status).toBe('no_key')
  })

  it('módulo de IA desligado: falha com código próprio, sem tentar de novo sozinha', async () => {
    const { db, state } = fakeDb(source())
    const d = deps(
      {
        db,
        resolveFamily: vi.fn(async () => ({ ok: false as const, reason: 'module_off' as const })),
      },
      { [FILE_PATH]: bytes('texto') },
    )
    expect(await indexSource(d, ARGS)).toMatchObject({ outcome: 'failed', code: 'module_off' })
    expect(state.calls).toEqual(['load', 'mark:failed:module_off:'])
  })

  it('cota da IA incluída esgotada: failed ai_budget', async () => {
    const { db, state } = fakeDb(source())
    const d = deps(
      { db, embed: vi.fn(async () => ({ ok: false as const, reason: 'budget' as const })) },
      { [FILE_PATH]: bytes('texto') },
    )
    expect(await indexSource(d, ARGS)).toMatchObject({ outcome: 'failed', code: 'ai_budget' })
    expect(state.calls.at(-1)).toBe('mark:failed:ai_budget:')
  })
})

describe('indexSource — falhas no meio e arquivo trocado', () => {
  const big = Array.from(
    { length: 130 },
    (_, i) => `Parágrafo ${i}: ${'palavra '.repeat(180)}`,
  ).join('\n\n')

  it('o provedor cai no 2.º lote: nunca marca pronto, não declara falha e a versão anterior continua ativa', async () => {
    const { db, state } = fakeDb(
      source({ status: 'ready', contentHash: 'velho', activeVersionId: 'v-anterior' }),
    )
    let call = 0
    const d = deps(
      {
        db,
        embed: vi.fn(async (texts: string[]): Promise<EmbedResult> => {
          call += 1
          return call === 1
            ? {
                ok: true,
                embeddings: texts.map(fakeEmbeddingVector),
                model: 'text-embedding-3-small',
              }
            : { ok: false, reason: 'failed' }
        }),
      },
      { [FILE_PATH]: bytes(big) },
    )
    expect(await indexSource(d, ARGS)).toMatchObject({ outcome: 'retry' })
    expect(state.calls.some((c) => c.startsWith('finish'))).toBe(false)
    expect(state.calls.at(-1)).toBe('mark:pending::')
    expect(state.version).toBeNull()
    expect(state.source?.activeVersionId).toBe('v-anterior')
  })

  it('resposta do provedor fora do contrato (invalid) é falha do material: embed_failed', async () => {
    const { db, state } = fakeDb(source())
    const d = deps(
      { db, embed: vi.fn(async () => ({ ok: false as const, reason: 'invalid' as const })) },
      { [FILE_PATH]: bytes('texto') },
    )
    expect(await indexSource(d, ARGS)).toMatchObject({ outcome: 'failed', code: 'embed_failed' })
    expect(state.calls.at(-1)).toBe('mark:failed:embed_failed:')
  })

  it('vetor com dimensão diferente de 1536 falha ANTES de gravar', async () => {
    const { db, state } = fakeDb(source())
    const d = deps(
      {
        db,
        embed: vi.fn(async (texts: string[]): Promise<EmbedResult> => ({
          ok: true,
          embeddings: texts.map((t) => fakeEmbeddingVector(t).slice(0, 768)),
          model: 'text-embedding-3-small',
        })),
      },
      { [FILE_PATH]: bytes('texto') },
    )
    expect(await indexSource(d, ARGS)).toMatchObject({ outcome: 'failed', code: 'embed_failed' })
    expect(state.calls.some((c) => c.startsWith('insert'))).toBe(false)
  })

  it('o provedor devolver vetores a menos falha antes de gravar', async () => {
    const { db, state } = fakeDb(source())
    const d = deps(
      {
        db,
        embed: vi.fn(async (texts: string[]): Promise<EmbedResult> => ({
          ok: true,
          embeddings: texts.slice(1).map(fakeEmbeddingVector),
          model: 'text-embedding-3-small',
        })),
      },
      {
        [FILE_PATH]: bytes(
          'Primeiro parágrafo.\n\n' + 'palavra '.repeat(400) + '\n\n' + 'outro '.repeat(400),
        ),
      },
    )
    expect((await indexSource(d, ARGS)).outcome).toBe('failed')
    expect(state.calls.some((c) => c.startsWith('insert'))).toBe(false)
  })

  it('conta de trechos que o banco gravou diferente da esperada falha', async () => {
    const { db, state } = fakeDb(source())
    const insertChunks = db.insertChunks
    db.insertChunks = async (...args) => (await insertChunks(...args)) - 1
    const d = deps({ db }, { [FILE_PATH]: bytes('texto') })
    expect(await indexSource(d, ARGS)).toMatchObject({
      outcome: 'failed',
      code: 'chunks_not_saved',
    })
    expect(state.calls.some((c) => c.startsWith('finish'))).toBe(false)
  })

  it('material editado durante a indexação: não ativa a versão velha e o banco reenfileira', async () => {
    const { db, state } = fakeDb(
      source({ status: 'ready', contentHash: 'velho', activeVersionId: 'v-anterior' }),
    )
    state.changeBlobAfterBegin = `${ORG}/33333333-3333-4333-8333-333333333333.md`
    const d = deps({ db }, { [FILE_PATH]: bytes('texto antigo') })
    expect(await indexSource(d, ARGS)).toMatchObject({ outcome: 'stale' })
    expect(state.source?.activeVersionId).toBe('v-anterior')
    expect(state.source?.contentHash).toBe('velho')
  })
})

describe('indexSource — organização e caminho', () => {
  it('a fonte de OUTRA clínica nem é lida: nada é baixado nem gravado', async () => {
    const { db, state } = fakeDb({ ...source()!, organizationId: OTHER })
    const d = deps({ db }, { [FILE_PATH]: bytes('segredo') })
    expect(await indexSource(d, ARGS)).toMatchObject({ outcome: 'skipped' })
    expect(state.calls).toEqual(['load'])
  })

  it('caminho do arquivo de outra clínica é recusado antes de baixar (bad_path)', async () => {
    const stolen = `${OTHER}/${FILE}.md`
    const { db, state } = fakeDb(source({ blobPath: stolen }))
    const d = deps({ db }, { [stolen]: bytes('segredo da outra clínica') })
    expect(await indexSource(d, ARGS)).toMatchObject({ outcome: 'failed', code: 'bad_path' })
    expect(d.embedCalls).toHaveLength(0)
    expect(state.calls).toEqual(['load', 'mark:failed:bad_path:'])
  })

  it('material arquivado é pulado sem tocar em nada', async () => {
    const { db, state } = fakeDb(source({ archived: true }))
    expect(await indexSource(deps({ db }), ARGS)).toMatchObject({ outcome: 'skipped' })
    expect(state.calls).toEqual(['load'])
  })
})

describe('indexSource — a causa da falha fica gravada', () => {
  it('arquivo que sumiu do Storage: file_missing', async () => {
    const { db, state } = fakeDb(source())
    expect(await indexSource(deps({ db }), ARGS)).toMatchObject({
      outcome: 'failed',
      code: 'file_missing',
    })
    expect(state.calls.at(-1)).toBe('mark:failed:file_missing:')
  })

  it('PDF só de imagens: pdf_sem_texto', async () => {
    const path = `${ORG}/${FILE}.pdf`
    const { db } = fakeDb(source({ blobPath: path, fileExt: 'pdf' }))
    const pdf = await makePdf([{ image: true }])
    const d = deps({ db }, { [path]: pdf })
    expect(await indexSource(d, ARGS)).toMatchObject({ outcome: 'failed', code: 'pdf_sem_texto' })
  })

  it('extensão que não é de texto nem das aceitas: unsupported_type', async () => {
    const { db } = fakeDb(source({ fileExt: 'exe' }))
    const d = deps({ db }, { [FILE_PATH]: bytes('MZ') })
    expect(await indexSource(d, ARGS)).toMatchObject({
      outcome: 'failed',
      code: 'unsupported_type',
    })
  })

  it('falha de extração: o log leva só o código, nunca a mensagem do leitor de PDF', async () => {
    const pdfPath = `${ORG}/${FILE}.pdf`
    const { db } = fakeDb(source({ blobPath: pdfPath, fileExt: 'pdf' }))
    const warn = vi.fn()
    const d = deps({ db, warn }, { [pdfPath]: bytes('%PDF-1.4 nome do paciente: Maria Souza') })
    expect(await indexSource(d, ARGS)).toMatchObject({ outcome: 'failed' })
    expect(warn).toHaveBeenCalledTimes(1)
    const detail = warn.mock.calls[0]?.[1] as Record<string, unknown>
    expect(Object.keys(detail).sort()).toEqual(['code', 'sourceId'])
  })

  it('arquivo vazio: file_empty; Storage fora do ar: tenta de novo (storage_unavailable), sem marcar falha', async () => {
    const { db, state } = fakeDb(source())
    expect(await indexSource(deps({ db }, { [FILE_PATH]: bytes('   \n ') }), ARGS)).toMatchObject({
      outcome: 'failed',
      code: 'file_empty',
    })
    const other = fakeDb(source())
    const down = deps({
      db: other.db,
      download: async () => ({ ok: false, error: 'storage_unavailable' }),
    })
    expect(await indexSource(down, ARGS)).toMatchObject({ outcome: 'retry' })
    expect(other.state.calls).toEqual(['load'])
    void state
  })
})
