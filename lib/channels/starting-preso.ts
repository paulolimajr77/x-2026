// Sessão presa em STARTING: prazo, intervalo e limite num lugar só. Porte de
// lib/channels/starting-preso.ts do Deskcomm (o contador aqui são as colunas starting_since e
// health_restarts do canal). Puro.

/** Um boot normal fica em STARTING por segundos; 5 min já é trava. */
export const PRAZO_STARTING_MS = 5 * 60_000
/** Depois de reiniciar, a sessão ganha o mesmo tempo de um boot antes de mexer outra vez. */
export const INTERVALO_ENTRE_RESTARTS_MS = 5 * 60_000
export const LIMITE_DE_RESTARTS = 3

export type EstadoDoVigiaDeStarting = {
  tentativas: number
  /** Instante (epoch ms) do último restart pedido; null se ainda não houve. */
  ultimoRestartEm: number | null
}

export type DecisaoDoStartingPreso =
  | {
      acao: 'aguardar'
      motivo: 'sem_relogio' | 'dentro_do_prazo' | 'intervalo'
    }
  /** `tentativas` já conta esta. */
  | { acao: 'reiniciar'; tentativas: number }
  | { acao: 'esgotado' }

/** A decisão para uma sessão que o WAHA diz estar em STARTING. */
export function decidirStartingPreso(entrada: {
  /** Há quanto tempo está em STARTING; null = ninguém marcou ainda. */
  msNoStatus: number | null
  estado: EstadoDoVigiaDeStarting
  agoraMs: number
}): DecisaoDoStartingPreso {
  const { msNoStatus, estado, agoraMs } = entrada
  if (msNoStatus === null) return { acao: 'aguardar', motivo: 'sem_relogio' }
  if (msNoStatus < PRAZO_STARTING_MS) return { acao: 'aguardar', motivo: 'dentro_do_prazo' }
  // Também antes de desistir: a última tentativa ganha o mesmo tempo de boot.
  if (
    estado.ultimoRestartEm !== null &&
    agoraMs - estado.ultimoRestartEm < INTERVALO_ENTRE_RESTARTS_MS
  ) {
    return { acao: 'aguardar', motivo: 'intervalo' }
  }
  if (estado.tentativas >= LIMITE_DE_RESTARTS) return { acao: 'esgotado' }
  return { acao: 'reiniciar', tentativas: estado.tentativas + 1 }
}
