'use server'
// Ações de Inteligência › Agentes de IA (2.9). A clínica é a ativa (getOrgForWrite); o banco
// confere de novo permissão e módulo em cada função. Os erros são chaves de agents.errors.
import { revalidatePath } from 'next/cache'
import { getTranslations } from 'next-intl/server'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { nomeDaCopia } from './nome-da-copia'
import { ehNomeDeAgenteRepetido } from './nome-repetido'
import { defaultToolIds } from './tools'
import {
  agentCreateSchema,
  agentDraftSchema,
  agentRenameSchema,
  publishErrorKey,
  publishNoteSchema,
} from './validation'

export type AgentActionResult = {
  ok: boolean
  error?: string
  id?: string
  /** Guardar rascunho: o número da versão em rascunho. */
  number?: number
}

type DbError = { code?: string; message: string } | null

const fail = (error: string): AgentActionResult => ({ ok: false, error })

const id = z.uuid('generic')

function finish(error: DbError, orgId: string, newId?: string | null): AgentActionResult {
  if (!error) {
    revalidatePath('/ia/agentes', 'layout')
    return newId ? { ok: true, id: newId } : { ok: true }
  }
  if (ehNomeDeAgenteRepetido(error)) return fail('nameTaken')
  const key = publishErrorKey(error)
  if (!key) logError(error.message, { route: 'ai-agents', orgId })
  return fail(key ?? 'generic')
}

async function asClinic<T>(
  renderedOrgId: string,
  permission: 'ai_channels.agents_edit' | 'ai_channels.agents_publish',
  input: z.ZodSafeParseResult<T>,
  work: (data: T, db: AppSupabaseClient, orgId: string) => Promise<AgentActionResult>,
): Promise<AgentActionResult> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
  if (!input.success) return fail(input.error.issues[0].message)
  if (!(await checkPermission(permission)).allowed) return fail('forbidden')
  const db = await createAuditedServerClient()
  if (!db) return fail('forbidden')
  return work(input.data, db, org.id)
}

/** Instruções e nome de apresentação iniciais vêm das mensagens, no idioma da clínica. */
export async function createAgent(renderedOrgId: string, values: unknown) {
  const input = agentCreateSchema.safeParse(values)
  return asClinic(renderedOrgId, 'ai_channels.agents_edit', input, async (data, db, orgId) => {
    const t = await getTranslations('agents.templates')
    const created = await db.rpc('create_ai_agent', {
      p_org: orgId,
      p_name: data.name,
      p_purpose: data.purpose,
      p_display_name: t(`${data.purpose}.displayName`),
      p_system_prompt: t(`${data.purpose}.systemPrompt`),
      p_tool_ids: defaultToolIds(data.purpose),
    })
    return finish(created.error, orgId, created.data)
  })
}

type AgentChange = { p_name?: string; p_mode?: string; p_paused?: boolean; p_archived?: boolean }

async function updateAgent(
  renderedOrgId: string,
  input: z.ZodSafeParseResult<{ id: string; change: AgentChange }>,
) {
  return asClinic(renderedOrgId, 'ai_channels.agents_edit', input, async (data, db, orgId) => {
    const { error } = await db.rpc('update_ai_agent', {
      p_org: orgId,
      p_agent: data.id,
      ...data.change,
    })
    return finish(error, orgId)
  })
}

export async function renameAgent(renderedOrgId: string, agentId: string, name: string) {
  const input = z
    .object({ id, change: z.object({ p_name: agentRenameSchema }) })
    .safeParse({ id: agentId, change: { p_name: name } })
  return updateAgent(renderedOrgId, input)
}

export async function setAgentMode(renderedOrgId: string, agentId: string, mode: string) {
  const input = z
    .object({ id, change: z.object({ p_mode: z.enum(['automatic', 'assisted'], 'generic') }) })
    .safeParse({ id: agentId, change: { p_mode: mode } })
  return updateAgent(renderedOrgId, input)
}

export async function setAgentPaused(renderedOrgId: string, agentId: string, paused: boolean) {
  const input = z
    .object({ id, change: z.object({ p_paused: z.boolean('generic') }) })
    .safeParse({ id: agentId, change: { p_paused: paused } })
  return updateAgent(renderedOrgId, input)
}

export async function archiveAgent(renderedOrgId: string, agentId: string) {
  const input = id
    .transform((target) => ({ id: target, change: { p_archived: true } }))
    .safeParse(agentId)
  return updateAgent(renderedOrgId, input)
}

export async function duplicateAgent(renderedOrgId: string, agentId: string) {
  const input = id.safeParse(agentId)
  return asClinic(renderedOrgId, 'ai_channels.agents_edit', input, async (target, db, orgId) => {
    // Arquivados também: o nome deles continua preso pelo índice único.
    const { data, error } = await db
      .from('ai_agents')
      .select('id, name')
      .eq('organization_id', orgId)
    if (error) return finish(error, orgId)
    const source = data.find((agent) => agent.id === target)
    if (!source) return fail('agentNotFound')
    const taken = new Set(data.map((agent) => agent.name))
    // Alguém pode tomar o nome entre a leitura e a gravação: tenta o seguinte.
    for (let attempt = 0; attempt < 3; attempt++) {
      const name = nomeDaCopia(source.name, taken, { teto: 120, raizVazia: 'Agente' })
      const copy = await db.rpc('duplicate_ai_agent', {
        p_org: orgId,
        p_agent: target,
        p_name: name,
      })
      if (!ehNomeDeAgenteRepetido(copy.error)) return finish(copy.error, orgId, copy.data)
      taken.add(name)
    }
    return fail('nameTaken')
  })
}

/**
 * Guarda o rascunho (sem mexer no que está no ar). Sem `versionId` o banco cria o rascunho a
 * partir da publicada; com ele, grava por cima desse rascunho.
 */
export async function saveAgentDraft(
  renderedOrgId: string,
  agentId: string,
  versionId: string | null,
  values: unknown,
  // updated_at do rascunho que a tela leu (null só quando ela não viu rascunho).
  seen: string | null,
) {
  const input = z
    .object({ id, versionId: id.nullable(), draft: agentDraftSchema, seen: seenSchema })
    .safeParse({ id: agentId, versionId, draft: values, seen })
  return asClinic(renderedOrgId, 'ai_channels.agents_edit', input, async (data, db, orgId) => {
    const { draft } = data
    const saved = await db.rpc('save_ai_agent_draft', {
      p_org: orgId,
      p_agent: data.id,
      p_version: data.versionId ?? undefined,
      p_config: {
        display_name: draft.displayName,
        system_prompt: draft.systemPrompt,
        credential_id: draft.model?.credentialId ?? null,
        provider: draft.model?.provider ?? null,
        model: draft.model?.model ?? null,
        knowledge_scope: draft.knowledgeScope,
      },
      p_channels: draft.channelIds,
      p_seen: data.seen ?? undefined,
    })
    const row = saved.data?.[0]
    if (saved.error || !row) return finish(saved.error ?? { message: 'empty' }, orgId)
    revalidatePath('/ia/agentes', 'layout')
    return { ok: true, id: row.version_id, number: row.version_number }
  })
}

const seenSchema = z.string('generic').max(40, 'generic').nullable()

const versionTarget = z.object({ id, versionId: id, note: publishNoteSchema, seen: seenSchema })

export async function publishAgent(
  renderedOrgId: string,
  agentId: string,
  versionId: string,
  note: string,
  // updated_at do rascunho que a pessoa viu ao decidir publicar.
  seen: string | null,
) {
  const input = versionTarget.safeParse({ id: agentId, versionId, note, seen })
  return asClinic(renderedOrgId, 'ai_channels.agents_publish', input, async (data, db, orgId) => {
    const { error } = await db.rpc('publish_ai_agent_version', {
      p_org: orgId,
      p_agent: data.id,
      p_version: data.versionId,
      p_note: data.note,
      p_seen: data.seen ?? undefined,
    })
    return finish(error, orgId)
  })
}

/** Voltar: o banco cria uma versão igual à escolhida e publica. */
export async function revertAgent(
  renderedOrgId: string,
  agentId: string,
  versionId: string,
  note: string,
) {
  const input = versionTarget.safeParse({ id: agentId, versionId, note, seen: null })
  return asClinic(renderedOrgId, 'ai_channels.agents_publish', input, async (data, db, orgId) => {
    const { error } = await db.rpc('revert_ai_agent_version', {
      p_org: orgId,
      p_agent: data.id,
      p_version: data.versionId,
      p_note: data.note,
    })
    return finish(error, orgId)
  })
}
