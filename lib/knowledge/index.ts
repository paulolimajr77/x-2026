// SÓ SERVIDOR. Índice dos materiais no contexto do agente: a lista que o modelo vê SEM embedding,
// no modo "direct". Porte de lib/agent-engine/agent/indice-de-conhecimento.ts do Deskcomm
// (c2b741e570): uma linha por material (`- [id] nome — resumo`), corte em degraus com orçamento
// fixo e SEMPRE declarado (um material nunca some sem o modelo saber que existe), cache em processo.
// Diferença: o resumo é o rótulo do tipo do material. O Deskcomm usa o primeiro par de FAQ ou o
// primeiro trecho, que o worker daqui não consegue ler (as tabelas de trechos ficam no schema
// `app`, fechado). Resumo melhor pede uma função do banco, fora desta tarefa.
import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'

const HEADER = '## Base de conhecimento da empresa (índice de documentos)'
const INSTRUCTION =
  'Para ler UM documento inteiro, chame read_source com o id entre colchetes. ' +
  'O resumo não substitui o texto: se a resposta depende do conteúdo, leia o documento — não invente.'
const NO_SUMMARY_NOTE =
  '(as últimas linhas vão só com id e nome — o resumo delas não coube no orçamento deste turno)'

/** Sem materiais, o bloco é omitido. */
export const EMPTY_INDEX = ''
export const DEFAULT_INDEX_BUDGET_TOKENS = 600
export const SUMMARY_MAX_CHARS = 140
export const SHORT_SUMMARY_MAX_CHARS = 60
export const CACHE_TTL_MS = 60_000
export const CACHE_MAX_ENTRIES = 100
const MAX_SOURCES = 500

export type IndexEntry = { id: string; name: string; summary: string }

/** Régua do Deskcomm (`countPayloadTokens`): 3,5 caracteres por token. */
export const countTokens = (text: string): number => Math.ceil(text.length / 3.5)

/** Colapsa espaços e quebras e corta em `max` caracteres, com reticências declaradas. */
export function cutText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, Math.max(1, max - 1)).trimEnd()}…`
}

const FILE_LABELS: Record<string, string> = {
  pdf: 'Documento PDF',
  md: 'Documento Markdown',
  csv: 'Planilha CSV',
  txt: 'Documento de texto',
}

export function summaryOf(source: { kind: string; fileExt: string }): string {
  if (source.kind === 'text') return 'Texto colado'
  return FILE_LABELS[source.fileExt] ?? 'Documento'
}

const outsideFooter = (n: number) =>
  `+${n} ${n === 1 ? 'material' : 'materiais'} fora do índice — peça pelo nome.`

function assemble(lines: readonly string[], footer: string | null, noSummary: boolean): string {
  return [
    HEADER,
    INSTRUCTION,
    ...(noSummary ? [NO_SUMMARY_NOTE] : []),
    ...lines,
    ...(footer ? [footer] : []),
  ].join('\n')
}

/**
 * Aplica o orçamento em DEGRAUS: (1) linha completa; (2) resumo curto; (3) guloso: primeiro a
 * cobertura (`- [id] nome` para todos que couberem) e, com o que sobrar, o resumo curto das
 * primeiras linhas; (4) rodapé "+N materiais fora do índice", que sai SOZINHO se nem ele couber.
 */
export function renderIndexWithinBudget(
  entries: readonly IndexEntry[],
  budgetTokens: number,
): string {
  if (entries.length === 0) return EMPTY_INDEX

  for (const cap of [SUMMARY_MAX_CHARS, SHORT_SUMMARY_MAX_CHARS]) {
    const block = assemble(
      entries.map((e) => `- [${e.id}] ${e.name} — ${cutText(e.summary, cap)}`),
      null,
      false,
    )
    if (countTokens(block) <= budgetTokens) return block
  }

  const reserve =
    countTokens(`${outsideFooter(entries.length)}\n`) + countTokens(`${NO_SUMMARY_NOTE}\n`)
  const cost = (line: string) => countTokens(`${line}\n`)
  const short = (e: IndexEntry) => `- [${e.id}] ${e.name}`
  const withSummary = (e: IndexEntry) =>
    `${short(e)} — ${cutText(e.summary, SHORT_SUMMARY_MAX_CHARS)}`

  const lines: string[] = []
  const hasSummary: boolean[] = []
  let used = countTokens(assemble([], null, false))
  for (const entry of entries) {
    const step = cost(short(entry))
    if (used + step + reserve > budgetTokens) break
    lines.push(short(entry))
    hasSummary.push(false)
    used += step
  }
  for (let i = 0; i < lines.length; i += 1) {
    const extra = cost(withSummary(entries[i]!)) - cost(lines[i]!)
    if (used + extra > budgetTokens) break
    lines[i] = withSummary(entries[i]!)
    hasSummary[i] = true
    used += extra
  }

  // A conta por linha é conservadora, não exata: se ainda passar, sai a ÚLTIMA linha (nunca o aviso).
  const build = (count: number) =>
    assemble(
      lines.slice(0, count),
      count < entries.length ? outsideFooter(entries.length - count) : null,
      hasSummary.slice(0, count).some((has) => !has),
    )
  let count = lines.length
  let block = build(count)
  while (countTokens(block) > budgetTokens && count > 0) {
    count -= 1
    block = build(count)
  }
  return countTokens(block) <= budgetTokens ? block : outsideFooter(entries.length)
}

type CacheEntry = { block: string; createdAt: number }
const cache = new Map<string, CacheEntry>()

/** Só para teste. */
export function clearKnowledgeIndexCache(): void {
  cache.clear()
}
/** Só para teste: prova do teto. */
export function knowledgeIndexCacheSize(): number {
  return cache.size
}

function remember(key: string, block: string, now: number): void {
  cache.delete(key)
  cache.set(key, { block, createdAt: now })
  while (cache.size > CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

/**
 * O bloco do índice, pronto para o prompt. Vazio quando não há material pronto; falha do banco
 * também dá vazio (o turno segue sem o índice, não cai). `sourceIds` nulo = todos da clínica.
 * A consulta roda sempre (é ela que lê `updated_at`, a invalidação de verdade do cache; o TTL só
 * limita a vida da entrada).
 */
export async function buildKnowledgeIndex(
  db: AppSupabaseClient,
  organizationId: string,
  sourceIds: readonly string[] | null,
  budgetTokens: number,
  deps: { now?: () => number; warn?: (message: string) => void } = {},
): Promise<string> {
  const ids =
    sourceIds === null
      ? null
      : [...new Set(sourceIds.map((id) => id.trim()).filter(Boolean))].sort()
  if (ids?.length === 0) return EMPTY_INDEX

  let query = db
    .from('knowledge_sources')
    .select('id, name, kind, file_ext, updated_at')
    .eq('organization_id', organizationId)
    .eq('status', 'ready')
  if (ids) query = query.in('id', ids)
  const { data, error } = await query.order('name').order('id').limit(MAX_SOURCES)
  if (error) {
    deps.warn?.(`índice de conhecimento não montado: ${error.code}`)
    return EMPTY_INDEX
  }
  if (!data?.length) return EMPTY_INDEX

  const latest = Math.max(
    ...data.map((row) => new Date(row.updated_at).getTime()).filter(Number.isFinite),
    0,
  )
  const key = [organizationId, ids ? ids.join(',') : '*', latest, budgetTokens].join('|')
  const now = (deps.now ?? Date.now)()
  const hit = cache.get(key)
  if (hit && now - hit.createdAt < CACHE_TTL_MS) return hit.block

  const block = renderIndexWithinBudget(
    data.map((row) => ({
      id: row.id,
      name: row.name,
      summary: summaryOf({ kind: row.kind, fileExt: row.file_ext }),
    })),
    budgetTokens,
  )
  if (block !== EMPTY_INDEX) remember(key, block, now)
  return block
}
