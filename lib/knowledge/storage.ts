// SÓ SERVIDOR. Leitura do arquivo de um material no Storage privado (bucket `knowledge`), por fetch
// direto: o serviço fala HTTP simples e a chave de serviço do app já existe no worker, então não
// entra dependência nova. Envio e exclusão do arquivo ficam para a 2.12c (a tela).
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
