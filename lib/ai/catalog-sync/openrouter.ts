// Catálogo da OpenRouter traduzido para as linhas de app.ai_model_catalog. Porte de
// lib/ai/catalogo/openrouter.ts do DeskcommCRM. Tradução pura: busca e gravação ficam em ./run.
import { isModelId } from '@/lib/ai/catalog'

export type OpenRouterModel = {
  id: string
  name?: string | null
  context_length?: number | null
  architecture?: { input_modalities?: string[] | null } | null
  pricing?: {
    prompt?: string | null
    completion?: string | null
    input_cache_read?: string | null
  } | null
  supported_parameters?: string[] | null
}

export type CatalogRow = {
  provider: string
  model_id: string
  display_name: string
  context_window: number | null
  input_micros_per_mtok: number | null
  output_micros_per_mtok: number | null
  cache_read_micros_per_mtok: number | null
  supports_tools: boolean
  supports_vision: boolean
}

const MAX_MICROS = 10_000_000_000 // teto do banco

/** Micros por 1 M de tokens: corta o ruído do float e sobe a fração; acima do teto = null. */
export function toMicros(value: number): number | null {
  if (value === 0) return 0
  const micros = Math.max(1, Math.ceil(Number(value.toFixed(4))))
  return micros > MAX_MICROS ? null : micros
}

/** Dólares por token → micros por 1 M de tokens. Desconhecido é null, nunca zero. */
export function dollarsPerTokenToMicros(value: string | null | undefined): number | null {
  if (value == null || value.trim() === '') return null
  const dollars = Number(value)
  if (!Number.isFinite(dollars) || dollars < 0) return null
  return toMicros(dollars * 1e12)
}

/** A coluna é `integer`: um número fora dela derrubaria o lote inteiro da fonte. */
export const contextWindow = (v: unknown): number | null =>
  Number.isInteger(v) && (v as number) > 0 && (v as number) <= 2_147_483_647 ? (v as number) : null

export function translateOpenRouterModel(m: OpenRouterModel): CatalogRow | null {
  const id = (m.id ?? '').trim()
  if (!isModelId(id)) return null
  return {
    provider: 'openrouter',
    model_id: id,
    display_name: ((m.name ?? '').trim() || id).slice(0, 200),
    context_window: contextWindow(m.context_length),
    input_micros_per_mtok: dollarsPerTokenToMicros(m.pricing?.prompt),
    output_micros_per_mtok: dollarsPerTokenToMicros(m.pricing?.completion),
    cache_read_micros_per_mtok: dollarsPerTokenToMicros(m.pricing?.input_cache_read),
    supports_tools: (m.supported_parameters ?? []).includes('tools'),
    supports_vision: (m.architecture?.input_modalities ?? []).includes('image'),
  }
}

/** Sem id repetido: o upsert não aceita a mesma linha duas vezes no mesmo comando. */
export function translateOpenRouter(models: readonly OpenRouterModel[]): CatalogRow[] {
  const byId = new Map<string, CatalogRow>()
  for (const m of models) {
    const row = translateOpenRouterModel(m)
    if (row) byId.set(row.model_id, row)
  }
  return [...byId.values()]
}
