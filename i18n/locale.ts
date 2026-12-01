/**
 * Idioma da interface. Sem idioma na URL: vem da clínica ativa (ActiveOrg.locale).
 * Sem sessão ou sem clínica (login, /no-clinic): o padrão abaixo.
 */
export const DEFAULT_LOCALE = 'pt-BR'
export const LOCALES = ['pt-BR', 'pt-PT'] as const
export type AppLocale = (typeof LOCALES)[number]
