// Ajuste do valor de uma venda (tarefa 1.29). Puro, em centavos, com as mesmas
// contas de app.redistribute_sale_pending: o novo total vale só para o que falta pagar.

export type RedistributeResult = {
  /** Os pendentes, na ordem do vencimento, com o valor novo (vazio = somem). */
  pending: number[]
  /** Sem pendente: a diferença vira um lançamento novo vencendo hoje. */
  newEntryCents: number | null
}

/**
 * Diferença repartida igualmente entre os pendentes (o último leva o resto do arredondamento).
 * Erros: 'total_below_received', 'pending_too_small'.
 */
export function redistributePending(
  pendingCents: readonly number[],
  receivedCents: number,
  newTotalCents: number,
): RedistributeResult {
  if (newTotalCents < receivedCents) throw new Error('total_below_received')
  const pendingSum = pendingCents.reduce((acc, v) => acc + v, 0)
  const diff = newTotalCents - receivedCents - pendingSum
  if (diff === 0) return { pending: [...pendingCents], newEntryCents: null }
  if (pendingCents.length === 0) return { pending: [], newEntryCents: diff }
  if (newTotalCents === receivedCents) return { pending: [], newEntryCents: null }

  const n = pendingCents.length
  const each = Math.trunc(diff / n)
  const rest = diff - each * n
  const pending = pendingCents.map((v, i) => v + each + (i === n - 1 ? rest : 0))
  if (pending.some((v) => v <= 0)) throw new Error('pending_too_small')
  return { pending, newEntryCents: null }
}
