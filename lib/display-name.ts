// Nome e iniciais mostrados na casca. Módulo puro (sem servidor): serve à tela e aos testes.

/** `full_name` dos dados da conta; sem ele, a parte do e-mail antes do "@". */
export function displayName(
  metadata: Record<string, unknown> | null | undefined,
  email: string | null | undefined,
): string {
  const full = metadata?.full_name
  if (typeof full === 'string' && full.trim()) return full.trim()
  return (email ?? '').split('@')[0]
}

/**
 * Duas letras para o avatar. Sigla com número no começo vale ("GO4 Clínica" → "GO"); senão, a
 * primeira letra da primeira e da última palavra; palavra única usa as duas primeiras.
 */
export function initials(name: string): string {
  const words = name.split(/[\s._-]+/).filter(Boolean)
  if (words.length === 0) return ''
  const [first] = words
  const acronym = first.length > 1 && /\d/.test(first)
  const letters =
    acronym || words.length === 1
      ? [...first].slice(0, 2).join('')
      : [...first][0] + [...words[words.length - 1]][0]
  return letters.toLocaleUpperCase()
}
