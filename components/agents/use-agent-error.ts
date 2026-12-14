import { useTranslations } from 'next-intl'

/** Chave de agents.errors (devolvida pelas ações) no texto da tela. */
export function useAgentError() {
  const t = useTranslations('agents.errors')
  return (key: string | undefined) => t((key ?? 'generic') as 'generic')
}
