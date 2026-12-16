// O canal mandou DESACELERAR: a mensagem não tem defeito, só não pode sair agora. Porte de
// lib/messaging/reenvio-desacelerado(.handler).ts do Deskcomm: aqui o reenvio é o próprio job
// send_message adiado (mesma linha `queued`, mesmas guardas, sem gastar tentativa). Puro.
export const MAX_REENVIOS = 4
export const ESPERA_PADRAO_MS = 60_000
export const ESPERA_MINIMA_MS = 30_000
export const ESPERA_MAXIMA_MS = 5 * 60_000

/** A espera pedida, dentro da faixa: nem martelar o canal, nem segurar a resposta por meia hora. */
export function esperaDoPedido(esperaMs: unknown): number {
  const pedida =
    typeof esperaMs === 'number' && Number.isFinite(esperaMs) && esperaMs > 0
      ? esperaMs
      : ESPERA_PADRAO_MS
  return Math.min(ESPERA_MAXIMA_MS, Math.max(ESPERA_MINIMA_MS, pedida))
}
