// Preço de serviço (doc 12 §31, §53, §63): avulso, pacote por faixa de quantidade e plano
// mensal. Funções puras, tudo em centavos inteiros (nunca float): serve às telas, às vendas
// (1.19) e aos testes.

/** Faixa do pacote: a partir de `minQty` atendimentos, cada um custa `unitCents`. */
export type Tier = { minQty: number; unitCents: number }

export type PricedService = { singlePriceCents: number; packageDiscountEnabled: boolean }

export type PackageQuote = {
  fullCents: number
  discountCents: number
  totalCents: number
  unitCents: number
}

export type TierRange = { from: number; to: number | null; unitCents: number }

function assertQty(qty: number): void {
  if (!Number.isInteger(qty) || qty < 1) {
    throw new RangeError(`A quantidade tem de ser um inteiro maior que zero (recebido: ${qty})`)
  }
}

const byMinQty = (a: Tier, b: Tier) => a.minQty - b.minQty

/** Faixas que valem: com o desconto desligado não vale nenhuma. */
const activeTiers = (s: PricedService, tiers: readonly Tier[]): Tier[] =>
  s.packageDiscountEnabled ? [...tiers].sort(byMinQty) : []

/** Valor de cada atendimento para a quantidade: maior faixa com minQty <= qtd, senão o avulso. */
export function unitPriceFor(s: PricedService, tiers: readonly Tier[], qty: number): number {
  assertQty(qty)
  let unit = s.singlePriceCents
  for (const t of activeTiers(s, tiers)) if (t.minQty <= qty) unit = t.unitCents
  return unit
}

/** Cheio = avulso x qtd; total = valor da faixa x qtd; desconto = cheio - total. */
export function packageQuote(s: PricedService, tiers: readonly Tier[], qty: number): PackageQuote {
  const unitCents = unitPriceFor(s, tiers, qty)
  const fullCents = s.singlePriceCents * qty
  const totalCents = unitCents * qty
  return { fullCents, discountCents: fullCents - totalCents, totalCents, unitCents }
}

/** Faixas de quantidade para o "Resumo para conferência" (a primeira é sempre o valor cheio). */
export function tierRanges(s: PricedService, tiers: readonly Tier[]): TierRange[] {
  const list = activeTiers(s, tiers)
  const ranges: TierRange[] = []
  const first = list[0]
  if (!first || first.minQty > 1) {
    ranges.push({ from: 1, to: first ? first.minQty - 1 : null, unitCents: s.singlePriceCents })
  }
  list.forEach((t, i) => {
    const next = list[i + 1]
    ranges.push({ from: t.minQty, to: next ? next.minQty - 1 : null, unitCents: t.unitCents })
  })
  return ranges
}

/** Divide o total em n parcelas: as n-1 primeiras truncadas e a última leva a sobra. */
export function splitInstallments(totalCents: number, n: number): number[] {
  if (!Number.isInteger(totalCents) || totalCents < 0) {
    throw new RangeError(`O total tem de ser um inteiro de centavos (recebido: ${totalCents})`)
  }
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(
      `O número de parcelas tem de ser um inteiro maior que zero (recebido: ${n})`,
    )
  }
  const base = Math.floor(totalCents / n)
  return Array.from({ length: n }, (_, i) => (i < n - 1 ? base : totalCents - base * (n - 1)))
}

/** Desconto de `percent`% sobre `cents`, para baixo até a unidade inteira da moeda (100 centavos). */
function discountedToUnit(cents: number, percent: number): number {
  const scaled = cents * (100 - percent) // inteiro: sem erro de ponto flutuante
  return Math.floor(scaled / 10_000) * 100
}

/** Sugestão de faixas: 5 atendimentos com -10% e 10 com -20%. */
export function suggestPackageTiers(singleCents: number): Tier[] {
  return [
    { minQty: 5, unitCents: discountedToUnit(singleCents, 10) },
    { minQty: 10, unitCents: discountedToUnit(singleCents, 20) },
  ]
}

/** Sugestão de mensalidade para 3, 6 e 12 meses: -5%, -10% e -15%. */
export function suggestPlanTerms(monthlyCents: number): Record<3 | 6 | 12, number> {
  return {
    3: discountedToUnit(monthlyCents, 5),
    6: discountedToUnit(monthlyCents, 10),
    12: discountedToUnit(monthlyCents, 15),
  }
}

/** Coluna "Pacote por atendimento" da lista: valor da primeira faixa e a partir de quantos. */
export function packageListing(
  s: PricedService,
  tiers: readonly Tier[],
): { unitCents: number; fromQty: number | null } {
  const first = activeTiers(s, tiers)[0]
  return first
    ? { unitCents: first.unitCents, fromQty: first.minQty }
    : { unitCents: s.singlePriceCents, fromQty: null }
}
