import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'

/**
 * Preço de tabela do avulso do serviço (1.32-I; sem preço por profissional), lido pela função
 * service_price_list: a coluna não é legível pela sessão (1.43). Só para quem vê valores.
 */
export async function readTablePrice(
  db: AppSupabaseClient,
  orgId: string,
  serviceId: string,
): Promise<
  { ok: true; cents: number | null } | { ok: false; error: { message: string; code?: string } }
> {
  const { data, error } = await db.rpc('service_price_list', { p_org: orgId })
  if (error) return { ok: false, error }
  const row = (data ?? []).find((r) => r.kind === 'single' && r.service_id === serviceId)
  return { ok: true, cents: row?.cents ?? null }
}
