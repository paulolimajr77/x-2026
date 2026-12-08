import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { tablePrice } from './price'

/** Preço de tabela do avulso para o serviço e o profissional (1.32-I), lido do banco. */
export async function readTablePrice(
  db: SupabaseClient,
  orgId: string,
  serviceId: string,
  professionalId: string,
): Promise<
  { ok: true; cents: number | null } | { ok: false; error: { message: string; code?: string } }
> {
  const [service, own] = await Promise.all([
    db
      .from('services')
      .select('single_price_cents')
      .eq('organization_id', orgId)
      .eq('id', serviceId)
      .maybeSingle(),
    db
      .from('service_professionals')
      .select('single_price_cents')
      .eq('organization_id', orgId)
      .eq('service_id', serviceId)
      .eq('user_id', professionalId)
      .maybeSingle(),
  ])
  const failure = service.error ?? own.error
  if (failure) return { ok: false, error: failure }
  return {
    ok: true,
    cents: tablePrice({
      servicePriceCents: (service.data?.single_price_cents as number | null) ?? null,
      professionalPriceCents: (own.data?.single_price_cents as number | null) ?? null,
    }),
  }
}
