// Regras de apresentação das telas de IA da clínica (puro: serve às páginas e aos componentes).
import type { CatalogModel } from '@/lib/ai/catalog-sync/picker'
import { AI_PROVIDER_COUNTRY, type AiProvider } from '@/lib/ai/catalog'
import type { AiSource, OriginLabel } from '@/lib/ai/choice'
import { POINTS, type AiPoint } from '@/lib/ai/points'

export type Choice = { credentialId: string; model: string }

export type UseView = {
  point: AiPoint
  moduleOn: boolean
  label: OriginLabel
  /** O que responde agora; null = sem modelo (ou módulo desligado). */
  now: { model: string; source: AiSource } | null
  /** A escolha com as chaves da clínica: a do próprio uso ou, fora os especialistas, a padrão. */
  own: (Choice & { fromPoint: boolean }) | null
}

export type CredentialOption = {
  id: string
  label: string
  provider: AiProvider
  models: string[]
  enabled: boolean
  /** Catálogo do provedor da chave; ausente = a lista é a da chave. */
  catalog?: CatalogModel[]
}

/** O uso segue o modelo padrão da clínica (especialista nunca segue). */
export const followsDefault = (point: AiPoint, moduleOn: boolean, hasOwnChoice: boolean): boolean =>
  moduleOn && !POINTS[point].specialist && !hasOwnChoice

/** País para onde o texto vai, no idioma da tela; null = não declarado. */
export function countryOf(provider: AiProvider, locale: string): string | null {
  const code = AI_PROVIDER_COUNTRY[provider]
  return code ? (new Intl.DisplayNames(locale, { type: 'region' }).of(code) ?? code) : null
}
