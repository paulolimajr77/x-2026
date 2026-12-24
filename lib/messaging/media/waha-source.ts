/**
 * Baixa o binário de uma mídia no servidor WAHA do canal (porte de lib/messaging/media/waha-source.ts
 * do Deskcomm, mudando só a costura: base, chave e sessão vêm do servidor cadastrado do canal, não de
 * variável de ambiente).
 *
 * O webhook anuncia a mídia no endereço INTERNO do WAHA. A URL anunciada nunca é seguida: dela sai só o
 * caminho do arquivo (`caminhoDoArquivo`), que tem de ser da sessão do próprio canal, e ele é remontado
 * sobre a base do servidor cadastrado. Endereço de outro host, de outra sessão ou com `..` é recusado.
 */
import { lerMidiaComTeto } from '@/lib/messaging/media/ler-midia-com-teto'
import type { FetchedMedia } from '@/lib/messaging/media/types'

const FETCH_TIMEOUT_MS = 30_000

export type WahaMediaServer = { baseUrl: string; apiKey: string; session: string }

/**
 * O caminho do arquivo no WAHA, ou `null` quando a URL não é de um arquivo daquela sessão. Formatos do
 * código do WAHA (`src/core/media`): `/api/files/<sessão>/<arquivo>` e `/api/s3/<bucket>/<sessão>/<arquivo>`.
 */
export function caminhoDoArquivo(mediaUrl: string, sessao: string): string | null {
  try {
    const m = /\/api\/(?:files|s3\/[^/]+)\/([^/]+)\/[^/]+$/.exec(new URL(mediaUrl).pathname)
    if (!m) return null
    const segmentos = m[0].split('/').slice(1).map(decodeURIComponent)
    // `%` depois de decodificar é codificação dupla: nome de arquivo do WAHA não tem.
    if (segmentos.some((s) => s === '.' || s === '..' || /[/\\%\p{Cc}]/u.test(s))) return null
    return decodeURIComponent(m[1]!) === sessao ? m[0] : null
  } catch {
    return null
  }
}

export async function fetchWahaMedia(
  server: WahaMediaServer,
  mediaUrl: string,
  hintMime?: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<FetchedMedia> {
  const caminho = caminhoDoArquivo(mediaUrl, server.session)
  if (!caminho) throw new Error('waha_media_untrusted_host')
  const res = await fetchImpl(`${server.baseUrl.replace(/\/+$/, '')}${caminho}`, {
    headers: server.apiKey ? { 'X-Api-Key': server.apiKey } : {},
    // O WAHA entrega o arquivo direto; um 3xx cai no `!res.ok` abaixo (e a chave não sai do servidor).
    redirect: 'manual',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`waha_media_${res.status}`)
  const buffer = await lerMidiaComTeto(res)
  return { buffer, mime: res.headers.get('content-type') || hintMime || 'application/octet-stream' }
}
