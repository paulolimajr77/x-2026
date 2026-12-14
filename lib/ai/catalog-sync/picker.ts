// O que o seletor de modelo oferece. Puro: a tela (cliente) importa.
import { filterModels, POINTS, type AiPoint } from '@/lib/ai/points'
import { isBatchVariant } from './batch-variant'

export type CatalogModel = {
  model: string
  name: string
  input: number | null
  output: number | null
  tools: boolean
}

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
  if ((point && POINTS[point].specialist) || provider === 'custom' || catalog.length === 0) {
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
