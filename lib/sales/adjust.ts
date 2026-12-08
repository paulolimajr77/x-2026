// Ajuste do valor de uma venda (tarefa 1.10d; também a 1.29). Puro, em centavos, com as mesmas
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

export type SuggestedChangeInput = {
  currentTotalCents: number
  quantity: number
  /** Sessões que ainda não foram usadas. */
  remaining: number
  /** Valor do pack do novo profissional (nulo = sem referência: não há sugestão). */
  newPackTotalCents: number | null
  receivedCents: number
}

/**
 * Valor sugerido na troca: o que já foi usado fica no preço de agora; o que falta vai pelo pack do
 * novo profissional, proporcional às sessões. Nunca abaixo do já recebido.
 */
export function suggestedChangeTotal(input: SuggestedChangeInput): number | null {
  const { currentTotalCents, quantity, remaining, newPackTotalCents, receivedCents } = input
  if (newPackTotalCents === null || quantity <= 0) return null
  const used = quantity - remaining
  const total =
    Math.round((currentTotalCents * used) / quantity) +
    Math.round((newPackTotalCents * remaining) / quantity)
  return Math.max(total, receivedCents)
}

/**
 * Valor do pack para cada profissional candidato à troca (1.33): quem tem preço próprio no pack usa
 * o dele; quem não tem usa o valor do pack do serviço. Venda sem pack (nulo): só quem tem preço
 * próprio tem referência.
 */
export function packTotalsFor(input: {
  servicePackTotalCents: number | null
  professionalIds: readonly string[]
  ownPrices: readonly { userId: string; totalCents: number }[]
}): Record<string, number> {
  const totals: Record<string, number> = {}
  for (const id of input.professionalIds) {
    const own = input.ownPrices.find((p) => p.userId === id)
    if (own) totals[id] = own.totalCents
    else if (input.servicePackTotalCents !== null) totals[id] = input.servicePackTotalCents
  }
  return totals
}
