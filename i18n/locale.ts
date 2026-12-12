/**
 * Idioma da interface. Sem idioma na URL: vem da clínica ativa (ActiveOrg.locale).
 * Sem sessão ou sem clínica (login, /no-clinic): o padrão abaixo.
 */
export const DEFAULT_LOCALE = 'pt-BR'
export const LOCALES = ['pt-BR', 'pt-PT'] as const
export type AppLocale = (typeof LOCALES)[number]

const MAX_ACCEPT_LANGUAGE = 512

/**
 * Idioma pelo cabeçalho Accept-Language do navegador (tela de Entrada, sem clínica ativa).
 * O primeiro item em português decide: pt-PT (qualquer caixa) → pt-PT; pt-BR ou só "pt" → pt-BR.
 * Sem português, vazio ou "*": o padrão. O cabeçalho é cortado antes de ler.
 */
export function localeFromAcceptLanguage(header: string | null): AppLocale {
  for (const part of (header ?? '').slice(0, MAX_ACCEPT_LANGUAGE).split(',')) {
    const tag = part.split(';')[0].trim().toLowerCase()
    if (tag === 'pt-pt') return 'pt-PT'
    if (tag === 'pt' || tag.startsWith('pt-')) return 'pt-BR'
  }
  return DEFAULT_LOCALE
}
