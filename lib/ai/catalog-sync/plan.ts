// A regra da sincronização: o que gravar, depreciar e ressuscitar. Porte de
// lib/ai/catalogo/sincronizar.ts do DeskcommCRM. Sumir da origem é depreciar, nunca apagar; o
// escopo por fonte é de quem lê `existing`.
import type { CatalogRow } from './openrouter'

export type ExistingModel = { model_id: string; deprecated_at: string | null }

/** Origem com menos que esta fração dos ativos conhecidos (resposta parcial) aborta a rodada. */
export const SANITY_FLOOR = 0.5

export class SuspiciousCatalogError extends Error {
  constructor(
    readonly received: number,
    readonly known: number,
  ) {
    super(`catalog_suspicious: ${received} modelos contra ${known} conhecidos`)
    this.name = 'SuspiciousCatalogError'
  }
}

export function planSync(rows: readonly CatalogRow[], existing: readonly ExistingModel[]) {
  // A primeira rodada parte de zero: qualquer quantidade passa.
  const active = existing.filter((m) => m.deprecated_at === null)
  if (active.length > 0 && rows.length < active.length * SANITY_FLOOR) {
    throw new SuspiciousCatalogError(rows.length, active.length)
  }
  const incoming = new Set(rows.map((r) => r.model_id))
  return {
    upsert: [...rows],
    deprecate: active.filter((m) => !incoming.has(m.model_id)).map((m) => m.model_id),
    revive: existing
      .filter((m) => m.deprecated_at !== null && incoming.has(m.model_id))
      .map((m) => m.model_id),
  }
}
