// SÓ SERVIDOR. Leitura do arquivo de um material no Storage privado (bucket `knowledge`), por fetch
// direto: o serviço fala HTTP simples e a chave de serviço do app já existe no worker, então não
// entra dependência nova. Leitura (worker e app), envio e exclusão (rota de envio da tela, 2.12c).
import 'server-only'

export const MAX_FILE_BYTES = 20 * 1024 * 1024
const BUCKET = 'knowledge'
const TIMEOUT_MS = 30_000

export type DownloadResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; error: 'bad_path' | 'file_missing' | 'file_too_big' | 'storage_unavailable' }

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
  deps: { fetchImpl?: typeof fetch; env?: Record<string, string | undefined> } = {},
): Promise<DownloadResult> {
  if (!isOwnPath(organizationId, blobPath)) return { ok: false, error: 'bad_path' }
  const env = deps.env ?? process.env
  const base = env.STORAGE_URL?.replace(/\/+$/, '')
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key) return { ok: false, error: 'storage_unavailable' }

  try {
    const response = await (deps.fetchImpl ?? fetch)(`${base}/object/${BUCKET}/${blobPath}`, {
      headers: { Authorization: `Bearer ${key}`, apikey: key },
      // O serviço é nosso e interno: redirecionar levaria a chave a outro host.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    // O Storage responde 400 com "not_found" no corpo quando o objeto não existe.
    if (response.status === 404 || response.status === 400)
      return { ok: false, error: 'file_missing' }
    if (!response.ok) return { ok: false, error: 'storage_unavailable' }
    if (Number(response.headers.get('content-length') ?? 0) > MAX_FILE_BYTES) {
      return { ok: false, error: 'file_too_big' }
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length > MAX_FILE_BYTES) return { ok: false, error: 'file_too_big' }
    return { ok: true, bytes }
  } catch {
    return { ok: false, error: 'storage_unavailable' }
  }
}

type Deps = { fetchImpl?: typeof fetch; env?: Record<string, string | undefined> }

/** O tipo vai pela extensão, nunca pelo que o navegador disse: o bucket só aceita esta lista. */
const MIME_BY_EXT = {
  pdf: 'application/pdf',
  md: 'text/markdown',
  csv: 'text/csv',
  txt: 'text/plain',
} as const

function storageTarget(organizationId: string, path: string, deps: Deps) {
  if (!isOwnPath(organizationId, path)) return 'bad_path' as const
  const env = deps.env ?? process.env
  const base = env.STORAGE_URL?.replace(/\/+$/, '')
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key) return 'storage_unavailable' as const
  return { url: `${base}/object/${BUCKET}/${path}`, key }
}

export type UploadResult = { ok: true } | { ok: false; error: 'bad_path' | 'storage_unavailable' }

/** Grava o arquivo no caminho `<clínica>/<uuid>.<ext>`; nunca sobrescreve (`x-upsert: false`). */
export async function uploadKnowledgeFile(
  organizationId: string,
  path: string,
  bytes: Uint8Array,
  ext: keyof typeof MIME_BY_EXT,
  deps: Deps = {},
): Promise<UploadResult> {
  const target = storageTarget(organizationId, path, deps)
  if (typeof target === 'string') return { ok: false, error: target }
  try {
    const response = await (deps.fetchImpl ?? fetch)(target.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${target.key}`,
        apikey: target.key,
        'content-type': MIME_BY_EXT[ext],
        'x-upsert': 'false',
      },
      body: bytes as BodyInit,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return response.ok ? { ok: true } : { ok: false, error: 'storage_unavailable' }
  } catch {
    return { ok: false, error: 'storage_unavailable' }
  }
}

/** Apaga o arquivo; o que já não existe conta como apagado. `false` = ficou órfão (a rota registra). */
export async function deleteKnowledgeFile(
  organizationId: string,
  path: string,
  deps: Deps = {},
): Promise<boolean> {
  const target = storageTarget(organizationId, path, deps)
  if (typeof target === 'string') return false
  try {
    const response = await (deps.fetchImpl ?? fetch)(target.url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${target.key}`, apikey: target.key },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return response.ok || response.status === 404 || response.status === 400
  } catch {
    return false
  }
}
