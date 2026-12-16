// Número restrito pelo WhatsApp: "Reconectar" pede confirmação (porte de
// lib/channels/restricao-na-reconexao.ts do Deskcomm). Reiniciar não tira a restrição e pode
// desvincular os aparelhos. Vale só com o número conectado: caído, parear de novo é a saída.

/** Resposta do servidor quando falta confirmar; também a chave que a tela reconhece. */
export const CODIGO_NUMERO_RESTRITO = 'numero_restrito'

// O mesmo prazo de app.channel_hold: restrição sem medida do WhatsApp vale 24 h.
const RESTRICAO_MS = 24 * 3_600_000

/** O código (463 ou 475) que exige confirmação; null = pode seguir. */
export function restricaoQuePedeConfirmacao(
  canal: { restricted_at: string | null; restricted_code: string | null },
  opcoes: { conectado: boolean; confirmou: boolean; now?: number },
): string | null {
  const { conectado, confirmou, now = Date.now() } = opcoes
  if (!conectado || confirmou || !canal.restricted_at) return null
  return now - Date.parse(canal.restricted_at) < RESTRICAO_MS ? canal.restricted_code : null
}
