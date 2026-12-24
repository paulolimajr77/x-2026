// SÓ SERVIDOR. Leitura, envio e exclusão de arquivo nos buckets PRIVADOS do Storage (`knowledge`,
// `org-sounds`), por fetch direto com a chave de serviço do app: o serviço fala HTTP simples e a
// chave já existe no worker, então não entra dependência nova. Quem chama confere o caminho
// (a clínica é a da sessão ou do job, nunca a do texto) ANTES de chamar aqui.
import 'server-only'

const TIMEOUT_MS = 30_000

export type StorageDeps = {
  fetchImpl?: typeof fetch
  env?: Record<string, string | undefined>
  /** Regrava o objeto do mesmo caminho (o caminho da mídia é fixo por mensagem: a nova tentativa é segura). */
  upsert?: boolean
}

export type ObjectDownload =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; error: 'file_missing' | 'file_too_big' | 'storage_unavailable' }

function target(bucket: string, path: string, deps: StorageDeps) {
  const env = deps.env ?? process.env
  const base = env.STORAGE_URL?.replace(/\/+$/, '')
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key) return null
  return { url: `${base}/object/${bucket}/${path}`, key }
}

export async function downloadObject(
  bucket: string,
  path: string,
  maxBytes: number,
  deps: StorageDeps = {},
): Promise<ObjectDownload> {
  const at = target(bucket, path, deps)
  if (!at) return { ok: false, error: 'storage_unavailable' }
  try {
    const response = await (deps.fetchImpl ?? fetch)(at.url, {
      headers: { Authorization: `Bearer ${at.key}`, apikey: at.key },
      // O serviço é nosso e interno: redirecionar levaria a chave a outro host.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    // O Storage responde 400 com "not_found" no corpo quando o objeto não existe.
    if (response.status === 404 || response.status === 400)
      return { ok: false, error: 'file_missing' }
    if (!response.ok) return { ok: false, error: 'storage_unavailable' }
    if (Number(response.headers.get('content-length') ?? 0) > maxBytes)
      return { ok: false, error: 'file_too_big' }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length > maxBytes) return { ok: false, error: 'file_too_big' }
    return { ok: true, bytes }
  } catch {
    return { ok: false, error: 'storage_unavailable' }
  }
}

/** Grava o arquivo; por padrão nunca sobrescreve (`x-upsert: false`). */
export async function uploadObject(
  bucket: string,
  path: string,
  bytes: Uint8Array,
  mime: string,
  deps: StorageDeps = {},
): Promise<boolean> {
  const at = target(bucket, path, deps)
  if (!at) return false
  try {
    const response = await (deps.fetchImpl ?? fetch)(at.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${at.key}`,
        apikey: at.key,
        'content-type': mime,
        'x-upsert': deps.upsert ? 'true' : 'false',
      },
      body: bytes as BodyInit,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return response.ok
  } catch {
    return false
  }
}

/** Apaga o arquivo; o que já não existe conta como apagado. `false` = ficou órfão (quem chama registra). */
export async function deleteObject(
  bucket: string,
  path: string,
  deps: StorageDeps = {},
): Promise<boolean> {
  const at = target(bucket, path, deps)
  if (!at) return false
  try {
    const response = await (deps.fetchImpl ?? fetch)(at.url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${at.key}`, apikey: at.key },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return response.ok || response.status === 404 || response.status === 400
  } catch {
    return false
  }
}

/**
 * Abre o objeto para ser entregue em fluxo (sem carregar tudo na memória), com `Range` se o navegador
 * pediu (áudio e vídeo precisam para avançar). Devolve a resposta do Storage; quem chama escolhe
 * os cabeçalhos que vão ao navegador, nunca os do Storage.
 */
export async function openObject(
  bucket: string,
  path: string,
  range: string | null,
  deps: StorageDeps = {},
): Promise<
  { ok: true; response: Response } | { ok: false; error: 'file_missing' | 'storage_unavailable' }
> {
  const at = target(bucket, path, deps)
  if (!at) return { ok: false, error: 'storage_unavailable' }
  // O prazo vale até o cabeçalho chegar: o corpo vai em fluxo e um arquivo grande não pode ser cortado.
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS)
  try {
    const response = await (deps.fetchImpl ?? fetch)(at.url, {
      headers: {
        Authorization: `Bearer ${at.key}`,
        apikey: at.key,
        ...(range && /^bytes=\d*-\d*$/.test(range) ? { range } : {}),
      },
      redirect: 'error',
      signal: abort.signal,
    })
    clearTimeout(timer)
    if (response.status === 404 || response.status === 400)
      return { ok: false, error: 'file_missing' }
    if (!response.ok) return { ok: false, error: 'storage_unavailable' }
    return { ok: true, response }
  } catch {
    clearTimeout(timer)
    return { ok: false, error: 'storage_unavailable' }
  }
}
