// Saudação do Início pela hora local da clínica (1.22). Módulo puro.
export type GreetingKey = 'morning' | 'afternoon' | 'evening'

/** < 12: Bom dia; < 18: Boa tarde; resto: Boa noite. */
export function greetingKey(hourLocal: number): GreetingKey {
  if (hourLocal < 12) return 'morning'
  if (hourLocal < 18) return 'afternoon'
  return 'evening'
}
