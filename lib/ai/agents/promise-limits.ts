// Limites de preço que a IA pode citar (2.13), como a função promise_limits os devolve.
import { z } from 'zod'

const shape = z.object({
  maxDiscountPercent: z.number().int().min(0).max(100).default(0),
  minPriceCents: z.number().int().min(0).nullish(),
})

/** Leitura defensiva: sem tabela ou com lixo, vale o padrão de fábrica (desconto 0, sem piso). */
export function promiseLimitsOf(data: unknown): {
  maxDiscountPercent: number
  minPriceCents: number | null
} {
  const parsed = shape.safeParse(data)
  return parsed.success
    ? {
        maxDiscountPercent: parsed.data.maxDiscountPercent,
        minPriceCents: parsed.data.minPriceCents ?? null,
      }
    : { maxDiscountPercent: 0, minPriceCents: null }
}
