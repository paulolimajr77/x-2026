// SÓ SERVIDOR. `read_source`: abre UM material pelo id, no turno do agente. Porte de
// lib/agent-engine/agent/ler-documento.ts do Deskcomm (c2b741e570). Não chama modelo nenhum (o
// custo não dobra por turno) nem embedding: lê o arquivo do Storage e extrai o texto, o mesmo
// caminho da indexação. Desfechos são ENSINO ao modelo, nunca exceção.
// Diferença: não há FAQ nem trechos para ler aqui (o worker não lê `app.knowledge_chunks`), então
// o texto sempre sai do arquivo.
import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { ExtractError, extractText } from './extract'
import { downloadKnowledgeFile, type DownloadResult } from './storage'

/** Teto da leitura por chamada (~5.700 tokens): uma política de 40 páginas não cabe num turno. */
export const READ_LIMIT_CHARS = 20_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ReadSourceResult =
  | {
      ok: true
      sourceId: string
      name: string
      content: string
      truncated: boolean
      /** Por que está incompleto; nulo quando o material veio inteiro. */
      note: string | null
    }
  | {
      ok: false
      error: {
        code: 'source_not_found' | 'source_not_ready' | 'source_empty' | 'internal_error'
        message: string
      }
    }

const fail = (
  code: Extract<ReadSourceResult, { ok: false }>['error']['code'],
  message: string,
): ReadSourceResult => ({
  ok: false,
  error: { code, message },
})

const NOT_FOUND = fail(
  'source_not_found',
  'não há material com esse id na base de conhecimento desta empresa — confira o id no índice de documentos (entre colchetes).',
)

const UNREADABLE: Record<string, string> = {
  file_not_text: 'o arquivo não é texto.',
  file_empty: 'o arquivo não tem texto.',
  file_too_big: 'o arquivo é grande demais para ler.',
  pdf_sem_texto: 'o PDF só tem imagens, sem texto para ler.',
}

export async function readSource(
  db: AppSupabaseClient,
  args: {
    /** Vem do agente ou da linha do job, nunca de texto recebido. */
    organizationId: string
    sourceId: string
    /** Materiais que o agente pode ler; nulo ou ausente = todos da clínica. */
    allowedIds?: readonly string[] | null
  },
  deps: { download?: (organizationId: string, blobPath: string) => Promise<DownloadResult> } = {},
): Promise<ReadSourceResult> {
  const sourceId = args.sourceId.trim()
  if (!UUID.test(sourceId)) return NOT_FOUND
  if (args.allowedIds && !args.allowedIds.includes(sourceId)) return NOT_FOUND

  const found = await db
    .from('knowledge_sources')
    .select('id, name, status, blob_path, file_ext')
    .eq('organization_id', args.organizationId)
    .eq('id', sourceId)
    .maybeSingle()
  if (found.error) return internal()
  const source = found.data
  if (!source || source.status === 'archived') return NOT_FOUND
  if (source.status !== 'ready') {
    return fail(
      'source_not_ready',
      'este material ainda não está pronto para consulta — responda com o que você já sabe e não invente o conteúdo dele.',
    )
  }

  const file = await (deps.download ?? downloadKnowledgeFile)(args.organizationId, source.blob_path)
  if (!file.ok) return internal()

  let text: string
  try {
    text = await extractText(file.bytes, source.file_ext)
  } catch (error) {
    if (!(error instanceof ExtractError)) return internal()
    return fail(
      'source_empty',
      `${UNREADABLE[error.code] ?? 'não consegui ler o texto deste material.'} Responda com o que você já sabe e não invente o conteúdo dele.`,
    )
  }

  const truncated = text.length > READ_LIMIT_CHARS
  return {
    ok: true,
    sourceId,
    name: source.name,
    content: truncated ? text.slice(0, READ_LIMIT_CHARS) : text,
    truncated,
    note: truncated
      ? `o material tem ${text.length} caracteres e a leitura entregou os primeiros ${READ_LIMIT_CHARS}; o restante não foi lido — não afirme o que só estaria lá.`
      : null,
  }
}

const internal = () =>
  fail(
    'internal_error',
    'não consegui ler este material agora — siga com o que você já sabe e não invente fatos.',
  )
