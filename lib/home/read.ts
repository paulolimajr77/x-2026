// SÓ SERVIDOR. O resumo do Início vem de uma função só (public.home_overview), que já conferiu
// clínica, permissão e alcance antes de ler qualquer tabela.
import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { HomeOverview, HomeScope } from './overview'

export async function loadHomeOverview(
  db: AppSupabaseClient,
  orgId: string,
  scope: HomeScope,
): Promise<HomeOverview> {
  const { data, error } = await db.rpc('home_overview', { p_org: orgId, p_scope: scope })
  if (error) throw new Error(`Início: falha ao ler o resumo: ${error.message}`)
  // O banco devolve `jsonb` (tipo `Json`, sem forma); `HomeOverview` descreve o que `home_overview` monta.
  return (data ?? {}) as HomeOverview
}
