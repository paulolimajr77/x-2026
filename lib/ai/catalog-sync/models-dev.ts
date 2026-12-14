// Modelos nativos (OpenAI, Anthropic, Google) pelo catálogo público models.dev. Porte de
// lib/ai/catalogo/models-dev.ts do DeskcommCRM. A lista de fabricantes é fechada de propósito:
// gateways revendem o mesmo modelo com outro id e outro preço.
import { z } from 'zod'
import { toMicros, type CatalogRow, contextWindow } from './openrouter'

const price = z.number().nonnegative().optional()
const model = z.object({
  id: z.string().regex(/^[a-zA-Z0-9._-]+$/),
  name: z.string().trim().min(1),
  tool_call: z.boolean(),
  type: z.string().optional(),
  status: z.string().optional(),
  modalities: z.object({ input: z.array(z.string()), output: z.array(z.string()) }),
  limit: z.object({ context: z.number().int().nonnegative().optional() }),
  cost: z.object({ input: price, output: price, cache_read: price }).optional(),
})
const provider = z.object({ models: z.record(z.string(), model) })
const catalog = z.object({ openai: provider, anthropic: provider, google: provider })

/** models.dev publica dólares por 1 M de tokens. */
const micros = (usd: number | undefined) => (usd === undefined ? null : toMicros(usd * 1e6))

/** Ids do endpoint nativo. Resposta fora do formato falha inteira. */
export function translateModelsDev(response: unknown): CatalogRow[] {
  return Object.entries(catalog.parse(response)).flatMap(([name, data]) =>
    Object.entries(data.models).flatMap(([id, m]): CatalogRow[] => {
      if (id !== m.id) throw new Error('catalogo_nativo_id_divergente')
      if (
        m.status === 'deprecated' ||
        (m.type !== undefined && m.type !== 'chat') ||
        !m.tool_call ||
        !m.modalities.input.includes('text') ||
        !m.modalities.output.includes('text')
      )
        return []
      return [
        {
          provider: name,
          model_id: m.id,
          display_name: m.name.slice(0, 200),
          context_window: contextWindow(m.limit.context),
          input_micros_per_mtok: micros(m.cost?.input),
          output_micros_per_mtok: micros(m.cost?.output),
          cache_read_micros_per_mtok: micros(m.cost?.cache_read),
          supports_tools: m.tool_call,
          supports_vision: m.modalities.input.includes('image'),
        },
      ]
    }),
  )
}
