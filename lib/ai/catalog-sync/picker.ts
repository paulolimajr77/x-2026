// O que o seletor de modelo oferece. Puro: a tela (cliente) importa.
import { z } from 'zod'
import { filterModels, POINTS, type AiPoint } from '@/lib/ai/points'
import { isBatchVariant } from './batch-variant'

export type CatalogModel = {
  model: string
  name: string
  input: number | null
  output: number | null
  tools: boolean
}

const listRow = z.object({
  provider: z.string(),
  model: z.string(),
  name: z.string(),
  input: z.number().nullable(),
  output: z.number().nullable(),
  tools: z.boolean(),
  manual: z.boolean(),
})

/**
 * As linhas de ai_catalog_list por provedor. Provedor que só tem preço manual não tem catálogo:
 * segue com a lista da chave.
 */
export function catalogsByProvider(rows: unknown): Partial<Record<string, CatalogModel[]>> {
  const all = z.array(listRow).parse(rows)
  const synced = new Set(all.filter((r) => !r.manual).map((r) => r.provider))
  const catalogs: Partial<Record<string, CatalogModel[]>> = {}
  for (const { provider, model, name, input, output, tools } of all) {
    if (synced.has(provider))
      (catalogs[provider] ??= []).push({ model, name, input, output, tools })
  }
  return catalogs
}

/** Especialista, `custom` e provedor sem catálogo usam os modelos da chave. */
export const usesCatalog = (
  provider: string,
  point: AiPoint | undefined,
  catalog: CatalogModel[],
): boolean => !(point && POINTS[point].specialist) && provider !== 'custom' && catalog.length > 0

/**
 * `catalog` já é o do provedor. Especialista, `custom` e provedor sem catálogo usam os modelos da
 * chave; `showAll` tira o filtro por uso.
 */
export function pickerModels({
  provider,
  point,
  catalog,
  keyModels,
  showAll,
}: {
  provider: string
  point?: AiPoint
  catalog: CatalogModel[]
  keyModels: string[]
  showAll?: boolean
}): CatalogModel[] {
  if (!usesCatalog(provider, point, catalog)) {
    const models = point && !showAll ? filterModels(point, keyModels) : keyModels
    return models.map((model) => ({ model, name: model, input: null, output: null, tools: true }))
  }
  return catalog
    .filter((m) => m.tools && !isBatchVariant(m.model))
    .sort(
      (a, b) =>
        (a.input ?? Number.MAX_SAFE_INTEGER) - (b.input ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name),
    )
}
