// SÓ SERVIDOR. O indexador: do arquivo de um material aos vetores buscáveis. Porte de
// workers/rag-indexer.ts do Deskcomm (c2b741e570): a fonte é a que o job nomeia, a versão nova só é
// ATIVADA depois de gravados todos os trechos e a anterior continua valendo se algo falhar no meio.
// Diferenças: não há FAQ nem catálogo (só arquivo e texto colado); a família do embedding é fixa na
// clínica; a ativação e o descarte são funções do banco da 2.12a (o worker não lê os trechos).
import 'server-only'
import { ExtractError, extractText } from './extract'
import { chunkText, contentHash } from './chunker'
import type { EmbedResult } from '@/lib/ai/embed'
import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODELS,
  type EmbeddingFamily,
  type FamilyResolution,
} from './embedding-key'
import { countTokens } from './index'
import type { DownloadResult } from './storage'

/** Trechos por chamada ao provedor e por gravação. */
export const CHUNKS_PER_BATCH = 100
/** Sem chave, a fonte volta à fila daqui a uma hora: tempo de alguém cadastrar. */
const NO_KEY_RETRY = '1 hour'

export type SourceToIndex = {
  id: string
  status: string
  archived: boolean
  blobPath: string
  fileExt: string
  contentHash: string | null
  activeVersionId: string | null
}

export type ChunkRow = {
  position: number
  content: string
  content_hash: string
  token_count: number
  embedding: number[]
}

/** As funções do banco da 2.12a. A organização é SEMPRE a da linha do job. */
export type KnowledgeIndexDb = {
  loadSource(organizationId: string, sourceId: string): Promise<SourceToIndex | null>
  beginVersion(organizationId: string, sourceId: string, model: string): Promise<string>
  insertChunks(organizationId: string, versionId: string, chunks: ChunkRow[]): Promise<number>
  finishVersion(
    organizationId: string,
    versionId: string,
    expected: number,
    contentHash: string,
    blobPath: string,
  ): Promise<boolean>
  markSource(
    organizationId: string,
    sourceId: string,
    status: 'pending' | 'indexing' | 'failed' | 'no_key',
    errorCode?: string,
    retryIn?: string,
  ): Promise<void>
}

export type IndexerDeps = {
  db: KnowledgeIndexDb
  resolveFamily(organizationId: string): Promise<FamilyResolution>
  embed(texts: string[], family: EmbeddingFamily, organizationId: string): Promise<EmbedResult>
  download(organizationId: string, blobPath: string): Promise<DownloadResult>
  warn(message: string, detail?: Record<string, unknown>): void
}

export type IndexOutcome =
  | { outcome: 'ready'; chunks: number; contentHash: string }
  | { outcome: 'skipped'; reason: 'not_found' | 'archived' | 'unchanged' }
  | { outcome: 'no_key' }
  | { outcome: 'failed'; code: string }
  /** O arquivo mudou no meio: o banco descartou a versão e já reenfileirou. */
  | { outcome: 'stale' }
  /** Falha de infraestrutura: tentar de novo sem marcar o material como falho. */
  | { outcome: 'retry'; reason: string }

/** Hash do que foi indexado: o texto e o MODELO (trocar de modelo refaz a base inteira). */
export function sourceHash(chunks: readonly string[], model: string): string {
  return contentHash(`${model}\u0000${chunks.join('\n---\n')}`)
}

/**
 * Indexa UMA fonte, do zero, numa versão nova. Nunca lança por causa do conteúdo: o motivo vira
 * `error_code` do material (estável, a tela traduz). Falha de banco sobe como exceção.
 */
export async function indexSource(
  deps: IndexerDeps,
  args: { organizationId: string; sourceId: string },
): Promise<IndexOutcome> {
  const { organizationId: org, sourceId } = args
  const { db } = deps
  const fail = async (code: string): Promise<IndexOutcome> => {
    await db.markSource(org, sourceId, 'failed', code)
    return { outcome: 'failed', code }
  }
  const noKey = async (): Promise<IndexOutcome> => {
    await db.markSource(org, sourceId, 'no_key', 'no_key', NO_KEY_RETRY)
    return { outcome: 'no_key' }
  }

  // Filtrado pela clínica do job: material de outra clínica nem é lido.
  const source = await db.loadSource(org, sourceId)
  if (!source) return { outcome: 'skipped', reason: 'not_found' }
  if (source.archived || source.status === 'archived')
    return { outcome: 'skipped', reason: 'archived' }

  // O caminho é conferido (é desta clínica?) ANTES de qualquer pedido ao Storage.
  const file = await deps.download(org, source.blobPath)
  if (!file.ok) {
    if (file.error === 'storage_unavailable') return { outcome: 'retry', reason: file.error }
    return fail(file.error)
  }

  let chunks: string[]
  try {
    chunks = chunkText(await extractText(file.bytes, source.fileExt))
  } catch (error) {
    if (!(error instanceof ExtractError)) throw error
    // A causa fica no log (nunca na tela): o código é a chave estável.
    // Só o código: a mensagem do leitor de PDF pode trazer pedaço do arquivo.
    deps.warn('extração falhou', { sourceId, code: error.code })
    return fail(error.code)
  }
  if (chunks.length === 0) return fail('file_empty')

  const family = await deps.resolveFamily(org)
  if (!family.ok) return family.reason === 'module_off' ? fail('module_off') : noKey()
  const model = EMBEDDING_MODELS[family.family]

  // Pula só o que está pronto, com o mesmo conteúdo e o mesmo modelo. `pending` com hash igual
  // reindexa de verdade: o worker não pode marcar pronto sem uma versão.
  const hash = sourceHash(chunks, model)
  if (source.status === 'ready' && source.contentHash === hash && source.activeVersionId !== null) {
    return { outcome: 'skipped', reason: 'unchanged' }
  }

  const versionId = await db.beginVersion(org, sourceId, model)
  let saved = 0
  for (let start = 0; start < chunks.length; start += CHUNKS_PER_BATCH) {
    const batch = chunks.slice(start, start + CHUNKS_PER_BATCH)
    const embedded = await deps.embed(batch, family.family, org)
    if (!embedded.ok) {
      if (embedded.reason === 'no_key') return noKey()
      if (embedded.reason === 'module_off') return fail('module_off')
      if (embedded.reason === 'budget') return fail('ai_budget')
      if (embedded.reason === 'invalid') return fail('embed_failed')
      // Provedor ou rede fora do ar: não é culpa do material. Descarta o que ficou pela metade
      // (volta a pendente, a versão anterior segue) e deixa a fila tentar de novo.
      await db.markSource(org, sourceId, 'pending')
      const reason = embedded.reason === 'no_credit' ? 'no_credit' : 'embed_unavailable'
      return { outcome: 'retry', reason }
    }
    // Conferido AQUI também, antes de gravar: dimensão errada derrubaria o lote inteiro no banco.
    const vectors = embedded.embeddings
    if (vectors.length !== batch.length || vectors.some((v) => v.length !== EMBEDDING_DIMENSIONS)) {
      return fail('embed_failed')
    }
    saved += await db.insertChunks(
      org,
      versionId,
      batch.map((content, i) => ({
        position: start + i,
        content,
        content_hash: contentHash(content),
        token_count: countTokens(content),
        embedding: vectors[i]!,
      })),
    )
  }
  // "Pronto" só depois de TODOS os trechos: trecho que não gravou derruba a indexação inteira.
  if (saved !== chunks.length) return fail('chunks_not_saved')

  // O banco confere os trechos e se o arquivo ainda é o mesmo; `false` = mudou no meio.
  const finished = await db.finishVersion(org, versionId, chunks.length, hash, source.blobPath)
  return finished
    ? { outcome: 'ready', chunks: chunks.length, contentHash: hash }
    : { outcome: 'stale' }
}
