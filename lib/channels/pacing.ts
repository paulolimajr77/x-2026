// O que fazer com a resposta de public.reserve_send_slot. Puro.
const MAX_INLINE_WAIT_SECONDS = 60

export function paceDelay(reserve: {
  allowed: boolean
  waitSeconds: number
  reason: string
}): { send: true } | { waitMs: number } | { retryInSeconds: number } {
  // 'unavailable' segue para o envio: o sendOutbound já recusa canal desligado ou inexistente.
  if (reserve.allowed || reserve.reason === 'unavailable') return { send: true }
  return reserve.waitSeconds <= MAX_INLINE_WAIT_SECONDS
    ? { waitMs: reserve.waitSeconds * 1000 }
    : { retryInSeconds: reserve.waitSeconds }
}
