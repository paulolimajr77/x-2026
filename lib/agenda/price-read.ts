import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { tablePrice } from './price'

/** Preço de tabela do avulso do serviço (1.32-I; sem preço por profissional), lido do banco. */
export async function readTablePrice(
  db: AppSupabaseClient,
  orgId: string,
  serviceId: string,
): Promise<
  { ok: true; cents: number | null } | { ok: false; error: { message: string; code?: string } }
> {
  const service = await db
    .from('services')
    .select('single_price_cents')
    .eq('organization_id', orgId)
    .eq('id', serviceId)
    .maybeSingle()
  if (service.error) return { ok: false, error: service.error }
  return {
    ok: true,
    cents: tablePrice({
      servicePriceCents: (service.data?.single_price_cents as number | null) ?? null,
    }),
  }
}
