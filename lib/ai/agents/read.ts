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
  channels: string[]
}

export async function readAgentList(
  db: AppSupabaseClient,
  orgId: string,
): Promise<AgentListItem[]> {
  const [{ data, error }, channels] = await Promise.all([
    db
      .from('ai_agents')
      .select(
        `id, name, purpose, operation_mode, paused_at, archived_at, published_version_id,
         versions:ai_agent_versions!ai_agent_versions_agent_id_organization_id_fkey(
           id, version_number, status,
           links:ai_agent_version_channels(channel_id))`,
      )
      .eq('organization_id', orgId)
      .is('archived_at', null)
      .order('name'),
    readChannels(db, orgId),
  ])
  if (error) throw new Error(`Agentes: falha ao ler: ${error.message}`)
  const channelName = new Map(channels.map((ch) => [ch.id, ch.name]))

  return data.map((agent) => {
    const { draft, published, base } = escolherVersoesDaTela(
      agent.versions,
      agent.published_version_id,
    )
    // Os canais do que está no ar; sem publicada, os do rascunho.
    const links = (published ?? base)?.links ?? []
    const names = links.flatMap((link) => channelName.get(link.channel_id) ?? [])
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
      channels: names.sort(),
    }
  })
}

export type AgentVersion = {
  id: string
  /** Carimbo do que a pessoa leu: o banco recusa gravar ou publicar se o rascunho mudou. */
  updatedAt: string
  number: number
  status: string
  displayName: string
  systemPrompt: string
  note: string | null
  publishedAt: string | null
  publishedBy: string | null
  channelIds: string[]
  /** Quais materiais de Conhecimento o agente lê: nenhum, todos ou os escolhidos. */
  knowledgeScope: 'off' | 'all' | 'selected'
  /** Null = o modelo do uso "Responder o paciente". */
  model: { credentialId: string; provider: string; model: string } | null
}

export type AgentChannel = { id: string; name: string; connected: boolean }

/** Pela função do banco: quem só vê agentes não lê a tabela de canais. */
async function readChannels(db: AppSupabaseClient, orgId: string): Promise<AgentChannel[]> {
  const { data, error } = await db.rpc('ai_agent_channels', { p_org: orgId })
  if (error) throw new Error(`Canais: falha ao ler: ${error.message}`)
  return data.map((ch) => ({ id: ch.id, name: ch.name, connected: ch.status === 'connected' }))
}

export type AgentDetail = {
  id: string
  name: string
  purpose: AgentPurpose
  mode: AgentListItem['mode']
  paused: boolean
  /** Mais nova primeiro. */
  versions: AgentVersion[]
  draft: AgentVersion | null
  published: AgentVersion | null
  /** De onde o editor parte (versoes-da-tela.ts). */
  base: AgentVersion | null
  channels: AgentChannel[]
  /** Há chave ligada e validada para o uso "Responder o paciente". */
  keyReady: boolean
  /** Materiais de Conhecimento prontos para o agente ler. */
  knowledgeReady: number
}

/** Agente não arquivado da clínica, ou null (a página responde 404). */
export async function readAgent(
  db: AppSupabaseClient,
  orgId: string,
  agentId: string,
): Promise<AgentDetail | null> {
  const [agentRes, channels, directoryRes, pointRes, countsRes] = await Promise.all([
    db
      .from('ai_agents')
      .select(
        `id, name, purpose, operation_mode, paused_at, published_version_id,
         versions:ai_agent_versions!ai_agent_versions_agent_id_organization_id_fkey(
           id, version_number, status, display_name, system_prompt, note, published_at,
           published_by, updated_at, credential_id, provider, model, knowledge_scope,
           links:ai_agent_version_channels(channel_id))`,
      )
      .eq('organization_id', orgId)
      .eq('id', agentId)
      .is('archived_at', null)
      .maybeSingle(),
    readChannels(db, orgId),
    db.rpc('org_directory', { p_org: orgId }),
    db.rpc('ai_point_overview', { p_org: orgId }),
    db.rpc('knowledge_counts', { p_org: orgId }),
  ])
  if (agentRes.error) throw new Error(`Agente: falha ao ler: ${agentRes.error.message}`)
  if (!agentRes.data) return null
  if (pointRes.error) throw new Error(`Usos de IA: falha ao ler: ${pointRes.error.message}`)
  if (countsRes.error) throw new Error(`Conhecimento: falha ao ler: ${countsRes.error.message}`)
  const agent = agentRes.data
  const names = new Map((directoryRes.data ?? []).map((p) => [p.user_id, p.display_name]))

  const versions = agent.versions
    .map((v): AgentVersion => ({
      id: v.id,
      updatedAt: v.updated_at,
      number: v.version_number,
      status: v.status,
      displayName: v.display_name,
      systemPrompt: v.system_prompt,
      note: v.note,
      publishedAt: v.published_at,
      publishedBy: v.published_by ? (names.get(v.published_by) ?? null) : null,
      channelIds: v.links.map((link) => link.channel_id),
      knowledgeScope: v.knowledge_scope as AgentVersion['knowledgeScope'],
      model:
        v.credential_id && v.provider && v.model
          ? { credentialId: v.credential_id, provider: v.provider, model: v.model }
          : null,
    }))
    .sort((a, b) => b.number - a.number)
  const { draft, published, base } = escolherVersoesDaTela(
    versions.map((v) => ({ ...v, version_number: v.number })),
    agent.published_version_id,
  )

  return {
    id: agent.id,
    name: agent.name,
    purpose: agent.purpose as AgentPurpose,
    mode: agent.operation_mode as AgentListItem['mode'],
    paused: agent.paused_at !== null,
    versions,
    draft,
    published,
    base,
    channels,
    keyReady: pointRes.data.some(
      (row) => row.point === 'agent_turn' && row.enabled && row.validated,
    ),
    knowledgeReady: countsRes.data[0]?.ready ?? 0,
  }
}
