// Quando um recado da conversa NÃO vira aviso (porte de policy.ts do Deskcomm). Decisão única do
// hook, pura. A idade da mensagem (2 minutos, cobre reentrega atrasada) se mede no servidor.
export const NOTICE_MAX_AGE_MS = 2 * 60_000

export function shouldNotifyInbound(input: {
  direction?: unknown
  status?: unknown
  conversationId?: string | null
  openConversationId?: string | null
  tabFocused: boolean
}): boolean {
  if (input.direction !== 'in') return false
  // Rascunho nunca é recado de paciente.
  if (input.status === 'draft') return false
  if (!input.conversationId) return false
  // A conversa que a pessoa está lendo, com a aba em foco, já se mostra sozinha.
  if (input.tabFocused && input.openConversationId === input.conversationId) return false
  return true
}

/** Relógio do servidor dos dois lados: computador com a hora errada não cala aviso. */
export function isFreshNotice(at: string | null, serverNow: string, maxAgeMs = NOTICE_MAX_AGE_MS) {
  const from = at ? Date.parse(at) : Number.NaN
  const now = Date.parse(serverNow)
  if (Number.isNaN(from) || Number.isNaN(now)) return false
  return now - from <= maxAgeMs
}
