// Custo da IA. Preços em micros de US$ por 1 milhão de tokens; custo em micros de US$, inteiro.

export type ModelPrice = {
  input: number
  output: number
  cached: number | null
  longThreshold: number | null
  longInput: number | null
  longOutput: number | null
  longCached: number | null
}

/** `inputTokens` já inclui os que vieram do cache. */
export type StepUsage = { inputTokens: number; outputTokens: number; cachedTokens: number }

/** A faixa longa vale por passo; o arredondamento (para cima) é um só, por chamada. */
export function costMicros(price: ModelPrice, steps: StepUsage[]): number {
  let total = 0
  for (const { inputTokens, outputTokens, cachedTokens } of steps) {
    const long = price.longThreshold !== null && inputTokens > price.longThreshold
    const input = (long ? price.longInput : null) ?? price.input
    const output = (long ? price.longOutput : null) ?? price.output
    const cache = (long ? price.longCached : price.cached) ?? input
    const cached = Math.min(cachedTokens, inputTokens)
    total += (inputTokens - cached) * input + cached * cache + outputTokens * output
  }
  return Math.ceil(total / 1_000_000)
}

/** Teto da reserva, antes de chamar: 3,5 caracteres por token mais a saída máxima. */
export function estimateMicros(price: ModelPrice, chars: number, maxOutputTokens: number): number {
  const inputTokens = Math.ceil((chars * 2) / 7)
  return costMicros(price, [{ inputTokens, outputTokens: maxOutputTokens, cachedTokens: 0 }])
}
