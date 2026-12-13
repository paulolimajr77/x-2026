// Lê uma página da listagem de modelos de cada provedor. Resposta de terceiro: nada é confiável.
import { z } from 'zod'
import { isModelId, type AiProvider } from './catalog'

const text = z.string().optional().catch(undefined)
const items = z.array(z.object({ id: text, name: text }).catch({})).catch([])
const page = z.object({
  data: items,
  models: items,
  has_more: z.boolean().catch(false),
  last_id: text,
  nextPageToken: text,
})

export function parseModelList(
  provider: AiProvider,
  json: unknown,
): { models: string[]; next: string | null } {
  const parsed = page.safeParse(json)
  if (!parsed.success) return { models: [], next: null }
  const body = parsed.data
  const google = provider === 'google'
  const ids = google
    ? body.models.map((m) => m.name?.replace(/^models\//, ''))
    : body.data.map((m) => m.id)
  const anthropicNext = provider === 'anthropic' && body.has_more ? body.last_id : undefined
  const next = google ? body.nextPageToken : anthropicNext
  const models = ids.filter((id): id is string => id !== undefined && isModelId(id))
  return { models: [...new Set(models)].sort(), next: next || null }
}
