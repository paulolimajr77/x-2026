// Faixa de contexto longo, aplicada ao preço do catálogo (que só publica a tarifa base). Porte de
// LIMIARES_DE_CONTEXTO_LONGO (pricing.ts) e custo-escalonado.ts do DeskcommCRM. Vale por passo.
import type { ModelPrice } from '@/lib/ai/pricing'

const OPENAI_LONG = new Set(['gpt-6.1-terra', 'gpt-6-luna', 'gpt-5.6-terra'])

function tier(model: string) {
  const parts = model.split(':')
  // ':free' é outra linha do catálogo, não a família paga.
  if (parts.slice(1).includes('free')) return null
  const base = parts[0] ?? ''
  const name = base
    .slice(base.indexOf('/') + 1)
    .replace(/-\d{8}$/, '')
    .replace(/-\d{4}-\d{2}-\d{2}$/, '')
  if (OPENAI_LONG.has(name)) return { threshold: 272_000, input: 2, output: 1.5 }
  if (name.replace(/\./g, '-') === 'claude-haiku-5-5') {
    return { threshold: 100_000, input: 5, output: 5 }
  }
  return null
}

export function withLongTier(model: string, price: ModelPrice): ModelPrice {
  const rule = tier(model)
  if (!rule) return price
  return {
    ...price,
    longThreshold: rule.threshold,
    longInput: price.input * rule.input,
    longOutput: Math.ceil(price.output * rule.output),
    longCached: price.cached === null ? null : price.cached * rule.input,
  }
}
