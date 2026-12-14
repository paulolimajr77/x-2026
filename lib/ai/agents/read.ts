// SÓ SERVIDOR. Leituras das telas de agentes, com a sessão da pessoa (a RLS filtra de novo).
import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { estadoDoAgente } from './no-ar'
import type { AgentPurpose } from './tools'
import { escolherVersoesDaTela } from './versoes-da-tela'

export type AgentState = 'active' | 'paused' | 'unpublished'

export type AgentListItem = {
  id: string
  name: string
  purpose: AgentPurpose
  mode: 'automatic' | 'assisted'
  paused: boolean
  state: AgentState
  liveVersion: number | null
  draftChanged: boolean
  /** Null: há canais, mas o perfil não pode ler o nome deles (RLS de channels). */
  channels: string[] | null
}

export async function readAgentList(
  db: AppSupabaseClient,
  orgId: string,
): Promise<AgentListItem[]> {
  const { data, error } = await db
    .from('ai_agents')
    .select(
      `id, name, purpose, operation_mode, paused_at, archived_at, published_version_id,
       versions:ai_agent_versions!ai_agent_versions_agent_id_organization_id_fkey(
         id, version_number, status,
         links:ai_agent_version_channels(channel:channels(name)))`,
    )
    .eq('organization_id', orgId)
    .is('archived_at', null)
    .order('name')
  if (error) throw new Error(`Agentes: falha ao ler: ${error.message}`)

  return data.map((agent) => {
    const { draft, published, base } = escolherVersoesDaTela(
      agent.versions,
      agent.published_version_id,
    )
    // Os canais do que está no ar; sem publicada, os do rascunho.
    const links = (published ?? base)?.links ?? []
    const names = links.flatMap((link) => (link.channel ? [link.channel.name] : []))
    return {
      id: agent.id,
      name: agent.name,
      // Os textos do banco são os dos checks.
      purpose: agent.purpose as AgentPurpose,
      mode: agent.operation_mode as AgentListItem['mode'],
      paused: agent.paused_at !== null,
      state: agent.paused_at
        ? 'paused'
        : estadoDoAgente(agent) === 'no_ar'
          ? 'active'
          : 'unpublished',
      liveVersion: published?.version_number ?? null,
      draftChanged: published !== null && draft !== null,
      channels: names.length === links.length ? names.sort() : null,
    }
  })
}
