// Saúde geral das conexões, para o ponto do menu (porte de deriveOverallHealth do Deskcomm).
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { restricaoQuePedeConfirmacao } from './restricao-na-reconexao'

export type ConnectionHealth = 'none' | 'connected' | 'connecting' | 'attention' | 'down'

export function overallHealth(
  channels: {
    status: string
    restricted_at: string | null
    restricted_code: string | null
    health_hold_reason: string | null
  }[],
): ConnectionHealth {
  if (channels.length === 0) return 'none'
  if (channels.some((c) => c.status === 'error' || c.status === 'disconnected')) return 'down'
  const held = channels.some(
    (c) =>
      c.health_hold_reason || restricaoQuePedeConfirmacao(c, { conectado: true, confirmou: false }),
  )
  if (held) return 'attention'
  return channels.some((c) => c.status === 'connecting') ? 'connecting' : 'connected'
}

/** Pela sessão da pessoa (RLS). Falha de leitura = sem ponto, nunca "nenhuma conexão". */
export async function loadConnectionHealth(db: AppSupabaseClient, orgId: string) {
  const { data } = await db
    .from('channels')
    .select('status, restricted_at, restricted_code, health_hold_reason')
    .eq('organization_id', orgId)
    .eq('kind', 'whatsapp_waha')
    .neq('status', 'disabled')
  return data ? overallHealth(data) : undefined
}
