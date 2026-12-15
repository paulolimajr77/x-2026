// SÓ SERVIDOR. A família do embedding (openai ou google) é gravada na clínica no primeiro material
// indexado e nunca troca sozinha: vetores de famílias diferentes não se comparam. O modelo é FIXO
// por família (1536 posições nas duas), não o da escada. Porte de lib/ai/embeddings/chave.ts do
// Deskcomm (c2b741e570); a escada de chaves é a resolveAiChain da 2.6c/2.7, não a do Deskcomm.
import 'server-only'
import { resolveAiChain, type AiStep } from '@/lib/ai/resolve'
import type { AppSupabaseClient } from '@/lib/supabase/types'

export const EMBEDDING_DIMENSIONS = 1536
export const EMBEDDING_MODELS = {
  openai: 'text-embedding-3-small',
  google: 'gemini-embedding-001',
} as const
export type EmbeddingFamily = keyof typeof EMBEDDING_MODELS

export const isEmbeddingFamily = (value: unknown): value is EmbeddingFamily =>
  value === 'openai' || value === 'google'

/** Só os degraus da família, já com o modelo fixo. Provedor próprio (custom) nunca entra. */
export function stepsOfFamily(steps: AiStep[], family: EmbeddingFamily): AiStep[] {
  return steps.flatMap((step) =>
    step.usable && step.provider === family
      ? [{ ...step, model: EMBEDDING_MODELS[family], baseUrl: null }]
      : [],
  )
}

export type FamilyResolution =
  | { ok: true; family: EmbeddingFamily }
  | { ok: false; reason: 'no_key' | 'module_off' | 'unpinned' }

/**
 * Indexar: a gravada, ou a do primeiro degrau openai/google da escada (grava na hora; se outra
 * indexação gravou antes, vale a que o banco devolve). Buscar: só a gravada, porque sem ela nada
 * foi indexado.
 */
export async function resolveFamily(
  db: AppSupabaseClient,
  organizationId: string,
  point: 'kb_index' | 'kb_search',
): Promise<FamilyResolution> {
  const { data, error } = await db
    .from('org_settings')
    .select('knowledge_embedding_family')
    .eq('organization_id', organizationId)
    .maybeSingle()
  if (error) throw new Error(`org_settings falhou: ${error.code}`)
  if (isEmbeddingFamily(data?.knowledge_embedding_family)) {
    return { ok: true, family: data.knowledge_embedding_family }
  }
  if (point === 'kb_search') return { ok: false, reason: 'unpinned' }

  const chain = await resolveAiChain(db, organizationId, point)
  if (!chain.ok)
    return { ok: false, reason: chain.reason === 'module_off' ? 'module_off' : 'no_key' }
  const first = chain.steps.find((step) => step.usable && isEmbeddingFamily(step.provider))
  if (!first?.usable || !isEmbeddingFamily(first.provider)) return { ok: false, reason: 'no_key' }

  const pinned = await db.rpc('knowledge_pin_embedding_family', {
    p_org: organizationId,
    p_family: first.provider,
  })
  if (pinned.error) throw new Error(`knowledge_pin_embedding_family falhou: ${pinned.error.code}`)
  return isEmbeddingFamily(pinned.data)
    ? { ok: true, family: pinned.data }
    : { ok: false, reason: 'no_key' }
}
