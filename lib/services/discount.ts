// Explicação do desconto (tarefa 1.10c): valor cheio, desconto e total, com o percentual e o
// valor por sessão. Puro e em centavos inteiros: serve à Nova venda, ao editor do serviço e aos
// testes.

export type DiscountExplanation = {
  discountCents: number
  /** Pontos-base (1429 = 14,29%), arredondado. */
  percentBp: number
  /** Para baixo: a sobra fica no total. */
  perSessionCents: number
}

export function explainDiscount(
  fullCents: number,
  totalCents: number,
  qty: number,
): DiscountExplanation {
  if (!Number.isInteger(qty) || qty < 1) {
    throw new RangeError(`A quantidade tem de ser um inteiro maior que zero (recebido: ${qty})`)
  }
  const discountCents = Math.max(fullCents - totalCents, 0)
  const percentBp = fullCents > 0 ? Math.round((discountCents * 10_000) / fullCents) : 0
  return { discountCents, percentBp, perSessionCents: Math.floor(totalCents / qty) }
}

/** Percentual inteiro para a tela (1429 → 14). */
export function formatPercentBp(bp: number): number {
  return Math.round(bp / 100)
}
