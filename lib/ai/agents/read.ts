// SÓ SERVIDOR. Leituras das telas de agentes, com a sessão da pessoa (a RLS filtra de novo).
import 'server-only'
import type { Database } from '@/lib/supabase/database.types'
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

/** Colunas de configuração da versão (2.9 e 2.10a) que o editor Completo lê e grava, como o banco as guarda. */
export const SETTING_KEYS = [
  'max_steps',
  'inbound_debounce_ms',
  'reply_min_interval_ms',
  'typing_indicator',
  'split_messages',
  'split_max_messages',
  'reply_rest_ms',
  'audio_transcription_enabled',
  'image_vision_enabled',
  'handoff_keywords',
  'handoff_sentiment_enabled',
  'handoff_legal_enabled',
  'handoff_notice',
  'team_pause_minutes',
  'phone_commands_enabled',
  'auto_return_enabled',
  'resume_after_return',
  'ignored_phone_phrases',
  'send_intake_form',
  'send_intake_form_when',
  'send_payment_details',
  'send_payment_details_when',
  'max_actions',
  'max_reply_chars',
  'reply_cap_count',
  'reply_cap_minutes',
  'reply_cap_pause_minutes',
  'greeting',
  'cost_budget_micros',
  'history_message_window',
  'history_token_window',
] as const
export type SettingKey = (typeof SETTING_KEYS)[number]
export type VersionSettings = Pick<
  Database['public']['Tables']['ai_agent_versions']['Row'],
  SettingKey
>

export type AdminKey = 'charge_on_booking' | 'register_dependent'
/** Chave do administrador: ligada por quem e quando (nome nulo se a pessoa saiu da clínica). */
export type AdminKeyState = { on: boolean; byName: string | null; at: string | null }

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
  knowledgeSourceIds: string[]
  knowledgeRequired: boolean
  toolIds: string[]
  /** Forma de app.ai_trigger_config_valid; chave ausente = padrão. */
  triggerConfig: Record<string, unknown>
  settings: VersionSettings
  adminKeys: Record<AdminKey, AdminKeyState>
  /** Null = o modelo do uso "Responder o paciente". */
  model: { credentialId: string; provider: string; model: string } | null
}

/** Canal de origem do paciente (lead_channels): o nome vem do i18n quando é de fábrica. */
export type OriginChannel = { id: string; name: string; defaultKey: string | null }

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
  /** Quando dois agentes servem, ganha o número menor (do agente, não da versão). */
  priority: number
  originChannels: OriginChannel[]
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

const adminKey = (
  on: boolean,
  by: string | null,
  at: string | null,
  names: Map<string, string>,
): AdminKeyState => ({ on, byName: by ? (names.get(by) ?? null) : null, at })

/** Agente não arquivado da clínica, ou null (a página responde 404). */
export async function readAgent(
  db: AppSupabaseClient,
  orgId: string,
  agentId: string,
): Promise<AgentDetail | null> {
  const [agentRes, channels, directoryRes, pointRes, countsRes, originRes] = await Promise.all([
    db
      .from('ai_agents')
      .select(
        `id, name, purpose, operation_mode, paused_at, priority, published_version_id,
         versions:ai_agent_versions!ai_agent_versions_agent_id_organization_id_fkey(
           id, version_number, status, display_name, system_prompt, note, published_at,
           published_by, updated_at, credential_id, provider, model, knowledge_scope,
           knowledge_source_ids, knowledge_required, tool_ids, trigger_config,
           max_steps, inbound_debounce_ms, reply_min_interval_ms, typing_indicator, split_messages,
           split_max_messages, reply_rest_ms, audio_transcription_enabled, image_vision_enabled,
           handoff_keywords, handoff_sentiment_enabled, handoff_legal_enabled, handoff_notice,
           team_pause_minutes, phone_commands_enabled, auto_return_enabled, resume_after_return,
           ignored_phone_phrases, send_intake_form, send_intake_form_when, send_payment_details,
           send_payment_details_when, max_actions, max_reply_chars, reply_cap_count,
           reply_cap_minutes, reply_cap_pause_minutes, greeting, cost_budget_micros,
           history_message_window, history_token_window,
           charge_on_booking, charge_on_booking_by, charge_on_booking_at,
           register_dependent, register_dependent_by, register_dependent_at,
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
    db
      .from('lead_channels')
      .select('id, default_key, name')
      .eq('organization_id', orgId)
      .is('archived_at', null)
      .order('name'),
  ])
  if (agentRes.error) throw new Error(`Agente: falha ao ler: ${agentRes.error.message}`)
  if (!agentRes.data) return null
  if (pointRes.error) throw new Error(`Usos de IA: falha ao ler: ${pointRes.error.message}`)
  if (originRes.error) throw new Error(`Origens: falha ao ler: ${originRes.error.message}`)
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
      knowledgeSourceIds: v.knowledge_source_ids,
      knowledgeRequired: v.knowledge_required,
      toolIds: v.tool_ids,
      // Cast: o banco guarda jsonb (Json); a forma é garantida pelo check ai_trigger_config_valid.
      triggerConfig: (v.trigger_config ?? {}) as Record<string, unknown>,
      // Cast: as chaves vêm de SETTING_KEYS (colunas da versão); o fromEntries perde o tipo por chave.
      settings: Object.fromEntries(SETTING_KEYS.map((key) => [key, v[key]])) as VersionSettings,
      adminKeys: {
        charge_on_booking: adminKey(
          v.charge_on_booking,
          v.charge_on_booking_by,
          v.charge_on_booking_at,
          names,
        ),
        register_dependent: adminKey(
          v.register_dependent,
          v.register_dependent_by,
          v.register_dependent_at,
          names,
        ),
      },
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
    priority: agent.priority,
    originChannels: originRes.data.map((c) => ({
      id: c.id,
      name: c.name ?? '',
      defaultKey: c.default_key,
    })),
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
