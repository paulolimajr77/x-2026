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
  /** Campo do editor que a validação recusou (a tela rola até ele). */
  field?: string
}

type DbError = { code?: string; message: string } | null

const fail = (error: string, field?: string): AgentActionResult =>
  field ? { ok: false, error, field } : { ok: false, error }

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
  if (!input.success) {
    const issue = input.error.issues[0]
    const last = issue.path.at(-1)
    return fail(issue.message, typeof last === 'string' ? last : undefined)
  }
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
    .object({ id, change: z.object({ p_mode: z.enum(['automatic'], 'generic') }) })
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
        knowledge_source_ids: draft.knowledgeSourceIds,
        knowledge_required: draft.knowledgeRequired,
        tool_ids: draft.toolIds,
        trigger_config: draft.triggerConfig,
        ...draft.settings,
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

/** "Vale na hora": a prioridade é do agente, não da versão (set_ai_agent_priority). */
export async function setAgentPriority(renderedOrgId: string, agentId: string, priority: unknown) {
  const input = z
    .object({
      id,
      priority: z.int('invalidPriority').min(0, 'invalidPriority').max(1000, 'invalidPriority'),
    })
    .safeParse({ id: agentId, priority })
  return asClinic(renderedOrgId, 'ai_channels.agents_edit', input, async (data, db, orgId) => {
    const { error } = await db.rpc('set_ai_agent_priority', {
      p_org: orgId,
      p_agent: data.id,
      p_priority: data.priority,
    })
    return finish(error, orgId)
  })
}

/** Texto de apresentação da IA (2.13): vale para toda a clínica; cada gravação cria uma versão. */
export async function setDisclosureText(renderedOrgId: string, text: string) {
  const input = z
    .string('generic')
    .trim()
    .min(10, 'disclosureSize')
    .max(500, 'disclosureSize')
    .safeParse(text)
  return asClinic(renderedOrgId, 'ai_channels.agents_publish', input, async (value, db, orgId) => {
    const { error } = await db.rpc('set_disclosure_text', { p_org: orgId, p_text: value })
    return finish(error, orgId)
  })
}

/**
 * O que a IA pode citar ao paciente (2.13): desconto máximo em % e menor preço em centavos (nulo =
 * sem piso). Só quem publica agentes; cada troca cria uma versão nova e o banco confere de novo.
 */
export async function setPromiseLimits(
  renderedOrgId: string,
  maxDiscountPercent: number,
  minPriceCents: number | null,
) {
  const input = z
    .object({
      percent: z
        .int('promiseLimitsInvalid')
        .min(0, 'promiseLimitsInvalid')
        .max(100, 'promiseLimitsInvalid'),
      minCents: z
        .int('promiseLimitsInvalid')
        .min(0, 'promiseLimitsInvalid')
        .max(100_000_000, 'promiseLimitsInvalid')
        .nullable(),
    })
    .safeParse({ percent: maxDiscountPercent, minCents: minPriceCents })
  return asClinic(renderedOrgId, 'ai_channels.agents_publish', input, async (data, db, orgId) => {
    const { error } = await db.rpc('set_promise_limits', {
      p_org: orgId,
      p_max_discount_percent: data.percent,
      p_min_price_cents: data.minCents ?? undefined,
    })
    return finish(error, orgId)
  })
}

/** Liga ou desliga uma camada de segurança da clínica (2.13): só o administrador que publica. */
export async function setGuardrailLayer(renderedOrgId: string, layer: string, enabled: boolean) {
  const input = z
    .object({
      layer: z.enum(
        ['jailbreak', 'promessa_semantica', 'estilo:sem_travessao_longo'],
        'invalidKey',
      ),
      enabled: z.boolean('generic'),
    })
    .safeParse({ layer, enabled })
  return asClinic(renderedOrgId, 'ai_channels.agents_publish', input, async (data, db, orgId) => {
    const { error } = await db.rpc('set_guardrail_layer', {
      p_org: orgId,
      p_layer: data.layer,
      p_enabled: data.enabled,
    })
    return finish(error, orgId)
  })
}

/**
 * Chaves da clínica (lei 5: dinheiro só com a chave do administrador). Só quem é administrador
 * e pode publicar liga; o banco confere de novo e registra quem e quando.
 */
export async function setAgentClinicKey(
  renderedOrgId: string,
  agentId: string,
  key: string,
  on: boolean,
) {
  const input = z
    .object({
      id,
      key: z.enum(['charge_on_booking', 'register_dependent'], 'invalidKey'),
      on: z.boolean('generic'),
    })
    .safeParse({ id: agentId, key, on })
  return asClinic(renderedOrgId, 'ai_channels.agents_publish', input, async (data, db, orgId) => {
    const { error } = await db.rpc('set_agent_clinic_key', {
      p_org: orgId,
      p_agent: data.id,
      p_key: data.key,
      p_on: data.on,
    })
    return finish(error, orgId)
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
