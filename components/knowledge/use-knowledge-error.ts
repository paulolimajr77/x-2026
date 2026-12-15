import { useTranslations } from 'next-intl'

/** Chave de knowledge.errors (devolvida pelas ações e pela rota) no texto da tela. */
export function useKnowledgeError() {
  const t = useTranslations('knowledge.errors')
  return (key: string | undefined) =>
    t(key && t.has(key as 'generic') ? (key as 'generic') : 'generic')
}
