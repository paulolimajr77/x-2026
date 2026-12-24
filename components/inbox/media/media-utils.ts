import type { ThreadMessage } from '@/lib/inbox/types'

/** O arquivo sai sempre pela rota do app, que confere a clínica a cada pedido (nunca o link do WAHA). */
export const mediaSrc = (messageId: string) => `/api/v1/messages/${messageId}/media`
/** `?baixar=1`: a rota dá nome ao arquivo no download. */
export const mediaDownloadSrc = (messageId: string) => `${mediaSrc(messageId)}?baixar=1`

/** Quanto o balão espera o arquivo chegar ao bucket antes de dizer que não veio. */
export const LOADING_WINDOW_MS = 10 * 60_000

export type MediaState = 'none' | 'ready' | 'loading' | 'unavailable' | 'expired'

/** shortcut: sem coluna de falha, "não veio" é a idade da mensagem; trocar se o worker passar a gravar o motivo. */
export function mediaStateOf(m: ThreadMessage, now: number): MediaState {
  if (!m.media_kind || ['none', 'location', 'contact'].includes(m.media_kind)) return 'none'
  if (m.media_expired_at) return 'expired'
  if (m.media_storage_path) return 'ready'
  return now - new Date(m.created_at).getTime() < LOADING_WINDOW_MS ? 'loading' : 'unavailable'
}
