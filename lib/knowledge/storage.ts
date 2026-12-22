// SÓ SERVIDOR. Leitura do arquivo de um material no Storage privado (bucket `knowledge`): leitura
// (worker e app), envio e exclusão (rota de envio da tela, 2.12c). O HTTP em si é comum aos buckets
// (lib/storage/objects.ts); aqui ficam o caminho `<clínica>/<uuid>.<ext>` e o tipo por extensão.
import 'server-only'
import {
  deleteObject,
  downloadObject,
  uploadObject,
  type ObjectDownload,
  type StorageDeps,
} from '@/lib/storage/objects'

export const MAX_FILE_BYTES = 20 * 1024 * 1024
const BUCKET = 'knowledge'

export type DownloadResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; error: 'bad_path' | Extract<ObjectDownload, { ok: false }>['error'] }

const FILE_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|md|csv|txt)$/

/**
 * `<organization_id>/<uuid>.<ext>`, exatamente. A organização é a da linha do job (ou do turno),
 * nunca a do texto: um caminho de outra clínica nem chega ao Storage.
 */
export function isOwnPath(organizationId: string, path: string): boolean {
  const [org, name, ...rest] = path.split('/')
  return org === organizationId && rest.length === 0 && FILE_NAME.test(name ?? '')
}

export async function downloadKnowledgeFile(
  organizationId: string,
  blobPath: string,
  deps: StorageDeps = {},
): Promise<DownloadResult> {
  if (!isOwnPath(organizationId, blobPath)) return { ok: false, error: 'bad_path' }
  return downloadObject(BUCKET, blobPath, MAX_FILE_BYTES, deps)
}

/** O tipo vai pela extensão, nunca pelo que o navegador disse: o bucket só aceita esta lista. */
const MIME_BY_EXT = {
  pdf: 'application/pdf',
  md: 'text/markdown',
  csv: 'text/csv',
  txt: 'text/plain',
} as const

export type UploadResult = { ok: true } | { ok: false; error: 'bad_path' | 'storage_unavailable' }

/** Grava o arquivo no caminho `<clínica>/<uuid>.<ext>`; nunca sobrescreve (`x-upsert: false`). */
export async function uploadKnowledgeFile(
  organizationId: string,
  path: string,
  bytes: Uint8Array,
  ext: keyof typeof MIME_BY_EXT,
  deps: StorageDeps = {},
): Promise<UploadResult> {
  if (!isOwnPath(organizationId, path)) return { ok: false, error: 'bad_path' }
  const stored = await uploadObject(BUCKET, path, bytes, MIME_BY_EXT[ext], deps)
  return stored ? { ok: true } : { ok: false, error: 'storage_unavailable' }
}

/** Apaga o arquivo; o que já não existe conta como apagado. `false` = ficou órfão (a rota registra). */
export async function deleteKnowledgeFile(
  organizationId: string,
  path: string,
  deps: StorageDeps = {},
): Promise<boolean> {
  if (!isOwnPath(organizationId, path)) return false
  return deleteObject(BUCKET, path, deps)
}
