// Erros da tela de conhecimento (2.12c) → chaves de `knowledge.errors`. A tela nunca mostra texto
// cru do banco, do Storage ou do leitor de arquivos.
import type { ExtractErrorCode } from './extract'

type DbError = { code?: string; message: string }

const DB_ERRORS: Record<string, string> = {
  forbidden: 'forbidden',
  module_off: 'moduleOff',
  version_changed: 'versionChanged',
  source_archived: 'sourceArchived',
  not_text: 'notText',
  not_found: 'notFound',
  invalid_name: 'invalidName',
}

/** Erro conhecido do banco; qualquer outro é `generic` (e quem chama registra). */
export function dbErrorKey(error: DbError): string | null {
  if (error.code === '42501') return 'forbidden'
  return DB_ERRORS[error.message] ?? null
}

const EXTRACT_ERRORS: Record<ExtractErrorCode, string> = {
  unsupported_type: 'unsupported',
  file_not_text: 'notText',
  file_empty: 'fileEmpty',
  file_too_big: 'fileTooBig',
  pdf_sem_texto: 'pdfNoText',
  pdf_failed: 'pdfFailed',
  csv_invalid: 'csvInvalid',
  csv_too_many_rows: 'csvTooMany',
}

export const extractErrorKey = (code: ExtractErrorCode): string => EXTRACT_ERRORS[code]

// `error_code` que o worker grava no material (lib/knowledge/indexer.ts) → o motivo mostrado.
const FAILURE_CODES: Record<string, string> = {
  ...EXTRACT_ERRORS,
  file_missing: 'fileMissing',
  bad_path: 'indexFailed',
  chunks_not_saved: 'indexFailed',
  retries_exhausted: 'indexFailed',
  embed_failed: 'embedFailed',
  ai_budget: 'aiBudget',
  module_off: 'moduleOff',
  no_key: 'noKey',
}

/** O motivo de um material "Com erro"; código novo que a tela ainda não conhece vira `indexFailed`. */
export const failureKey = (code: string | null): string =>
  (code ? FAILURE_CODES[code] : undefined) ?? 'indexFailed'

/** Em `pdf_sem_texto` repetir falharia igual: a tela não oferece "Tentar de novo". */
export const canRetry = (code: string | null): boolean => code !== 'pdf_sem_texto'
