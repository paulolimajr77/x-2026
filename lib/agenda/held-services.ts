import type { AppSupabaseClient } from '@/lib/supabase/types'

/**
 * Serviços que o paciente tem em venda não cancelada com saldo a marcar (`unscheduled > 0`).
 * Regra única da lista de serviço da ficha e da recusa ao trocar o serviço da marcação avulsa.
 */
export async function heldServiceIds(
  client: AppSupabaseClient,
  orgId: string,
  patientId: string,
): Promise<{ ids: string[]; error: { message: string; code?: string } | null; what: string }> {
  const sales = await client
    .from('sales')
    .select('id, service_id')
    .eq('organization_id', orgId)
    .eq('patient_id', patientId)
    .is('cancelled_at', null)
  if (sales.error) return { ids: [], error: sales.error, what: 'as vendas do paciente' }
  const list = sales.data ?? []
  if (list.length === 0) return { ids: [], error: null, what: '' }
  const balances = await client.rpc('sale_balances', {
    p_org: orgId,
    p_sale_ids: list.map((s) => s.id),
  })
  if (balances.error) return { ids: [], error: balances.error, what: 'o saldo das vendas' }
  const open = new Set((balances.data ?? []).filter((b) => b.unscheduled > 0).map((b) => b.sale_id))
  return {
    ids: [...new Set(list.filter((s) => open.has(s.id)).map((s) => s.service_id))],
    error: null,
    what: '',
  }
}
