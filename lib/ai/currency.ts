// Dinheiro de IA: franquia, orçamento e custo são sempre em dólar, em qualquer país (a exceção à
// regra da moeda da clínica). Inteiro em centavos de US$, nunca float. Módulo puro (sem
// servidor): serve ao servidor, à tela e aos testes.

export const AI_CURRENCY_SYMBOL = 'US$'

/** Módulos comerciais que usam IA (as chaves de public.org_modules). */
export const AI_MODULES = ['ai_agent', 'internal_assistant', 'ai_records'] as const
export type AiModule = (typeof AI_MODULES)[number]

export function isAiModule(moduleKey: string): moduleKey is AiModule {
  return (AI_MODULES as readonly string[]).includes(moduleKey)
}

/**
 * Texto digitado num campo em dólar -> centavos inteiros, ou null se não valer.
 * "5" = 500; "12,50" e "12.50" = 1250. Vazio, negativo, milhar ou mais de 2 casas: null (quem usa
 * decide o que o campo vazio significa).
 */
export function parseUsdToCents(input: string): number | null {
  // Até 12 dígitos inteiros: os centavos continuam exatos num `number`.
  const match = /^(\d{1,12})(?:[.,](\d{1,2}))?$/.exec(input.trim())
  if (!match) return null
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
}
