'use server'
// Ações de Configurações › Inteligência artificial (2.6c). A clínica é a ativa (getOrgForWrite) e
// o banco confere de novo: chaves só o Administrador(a). A chave chega em texto puro só em
// saveAiCredential, é cifrada aqui e nunca volta ao navegador.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { decryptSecret, encryptSecret } from '@/lib/crypto/aes-gcm'
import { logError } from '@/lib/observability/log-error'
import { isClinicAdmin } from '@/lib/roles/admin'
import { callModelAsServer } from '@/lib/supabase/ai-meter'
import { readAiSecret } from '@/lib/supabase/ai-secrets'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { parseAiBaseUrl } from './base-url'
import {
  AI_PROVIDERS,
  aiDbErrorKey,
  credentialSchema,
  isModelId,
  KEY_TEST_ERROR,
  optionalId,
  orgKeyContext,
  type AiActionResult,
} from './catalog'
import { AI_POINTS } from './points'
import { testProviderKey } from './test-key'

const fail = (error: string): AiActionResult => ({ ok: false, error })

const id = z.uuid('generic')
const point = z.enum(AI_POINTS, 'generic')
const model = z.string('invalidModel').trim()

function finish(error: { code?: string; message: string } | null, orgId: string): AiActionResult {
  if (!error) {
    revalidatePath('/ia/provedores')
    revalidatePath('/ia/chaves')
    return { ok: true }
  }
  const key = aiDbErrorKey(error)
  if (!key) logError(error.message, { route: 'ai-settings', orgId })
  return fail(key ?? 'generic')
}

async function asClinic<T>(
  renderedOrgId: string,
  permission: 'ai_channels.agents_view' | 'ai_channels.agents_edit',
  input: z.ZodSafeParseResult<T>,
  work: (data: T, db: AppSupabaseClient, orgId: string) => Promise<AiActionResult>,
): Promise<AiActionResult> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
  if (!input.success) return fail(input.error.issues[0].message)
  if (!(await checkPermission(permission)).allowed) return fail('forbidden')
  const db = await createAuditedServerClient()
  if (!db) return fail('forbidden')
  return work(input.data, db, org.id)
}

export async function saveAiCredential(renderedOrgId: string, _prev: unknown, fd: FormData) {
  const input = credentialSchema(parseAiBaseUrl).safeParse(Object.fromEntries(fd))
  return asClinic(
    renderedOrgId,
    'ai_channels.agents_view',
    input,
    async ({ id, label, provider, apiKey, baseUrl }, db, orgId) => {
      let ciphertext: string | null = null
      if (apiKey) {
        try {
          const context = orgKeyContext(orgId, provider)
          ciphertext = encryptSecret(apiKey, process.env.APP_ENCRYPTION_KEY ?? '', context)
        } catch {
          return fail('encryptionKey')
        }
      }
      const { error } = await db.rpc('save_ai_credential', {
        p_org: orgId,
        p_id: id || null,
        p_label: label,
        p_provider: provider,
        p_ciphertext: ciphertext,
        p_last4: apiKey.slice(-4) || null,
        p_base_url: baseUrl,
        p_terms_ack: fd.get('terms') === 'on',
      })
      return finish(error, orgId)
    },
  )
}

export async function setAiCredentialEnabled(
  renderedOrgId: string,
  credentialId: string,
  enabled: boolean,
) {
  const input = z
    .object({ id, enabled: z.boolean('generic') })
    .safeParse({ id: credentialId, enabled })
  return asClinic(renderedOrgId, 'ai_channels.agents_view', input, async (data, db, orgId) => {
    const { error } = await db.rpc('set_ai_credential_enabled', {
      p_org: orgId,
      p_id: data.id,
      p_enabled: data.enabled,
    })
    return finish(error, orgId)
  })
}

export async function deleteAiCredential(renderedOrgId: string, credentialId: string) {
  const input = id.safeParse(credentialId)
  return asClinic(renderedOrgId, 'ai_channels.agents_view', input, async (target, db, orgId) => {
    const { error } = await db.rpc('delete_ai_credential', { p_org: orgId, p_id: target })
    const result = finish(error, orgId)
    return result.error === 'credentialInUse' && error?.details
      ? { ...result, uses: error.details.split(',') }
      : result
  })
}

export async function testAiCredential(renderedOrgId: string, credentialId: string) {
  const input = id.safeParse(credentialId)
  return asClinic(renderedOrgId, 'ai_channels.agents_view', input, async (target, db, orgId) => {
    // Com a sessão da pessoa: é o que prova que ela é Administrador(a), ANTES do service_role.
    const allowed = await db.rpc('allow_ai_key_test', { p_org: orgId })
    if (allowed.error) return finish(allowed.error, orgId)
    if (!allowed.data) return fail('testLimit')
    const secret = await readAiSecret(orgId, target)
    if (secret.error) return finish(secret.error, orgId)
    const row = secret.data?.[0]
    if (!row) return fail('credentialNotFound')
    const provider = z.enum(AI_PROVIDERS).parse(row.provider)
    let apiKey: string
    try {
      const context = orgKeyContext(orgId, provider)
      const master = process.env.APP_ENCRYPTION_KEY ?? ''
      apiKey = decryptSecret(row.api_key_ciphertext, master, context)
    } catch {
      return fail('encryptionKey')
    }
    const test = await testProviderKey({ provider, apiKey, baseUrl: row.base_url })
    const recorded = await db.rpc('record_ai_credential_test', {
      p_org: orgId,
      p_id: target,
      p_status: test.status,
      p_models: test.models,
    })
    const result = finish(recorded.error, orgId)
    const refused = KEY_TEST_ERROR[test.status]
    return result.ok && refused ? fail(refused) : result
  })
}

/** Modelo padrão da clínica; chave vazia remove. */
export async function setAiDefaultModel(renderedOrgId: string, _prev: unknown, fd: FormData) {
  const input = z
    .object({ credentialId: optionalId, model })
    .refine((v) => !v.credentialId || isModelId(v.model), 'invalidModel')
    .safeParse(Object.fromEntries(fd))
  return asClinic(renderedOrgId, 'ai_channels.agents_edit', input, async (data, db, orgId) => {
    const { error } = await db.rpc('set_ai_default_model', {
      p_org: orgId,
      p_credential: data.credentialId || null,
      p_model: data.model,
    })
    return finish(error, orgId)
  })
}

export async function setAiPointModel(renderedOrgId: string, _prev: unknown, fd: FormData) {
  // Se o provedor da chave atende o uso, quem confere é o banco (provider_not_supported).
  const input = z
    .object({ point, credentialId: id, model: model.refine(isModelId, 'invalidModel') })
    .safeParse(Object.fromEntries(fd))
  return asClinic(renderedOrgId, 'ai_channels.agents_edit', input, async (data, db, orgId) => {
    const { error } = await db.rpc('set_ai_point_model', {
      p_org: orgId,
      p_point: data.point,
      p_credential: data.credentialId,
      p_model: data.model,
    })
    return finish(error, orgId)
  })
}

export async function resetAiPointModel(renderedOrgId: string, pointId: string) {
  const input = point.safeParse(pointId)
  return asClinic(renderedOrgId, 'ai_channels.agents_edit', input, async (name, db, orgId) => {
    const { error } = await db.rpc('reset_ai_point_model', { p_org: orgId, p_point: name })
    return finish(error, orgId)
  })
}

export async function setAiOwnKeysFirst(renderedOrgId: string, value: boolean) {
  const input = z.boolean('generic').safeParse(value)
  return asClinic(renderedOrgId, 'ai_channels.agents_view', input, async (first, db, orgId) => {
    const { error } = await db.rpc('set_ai_own_keys_first', { p_org: orgId, p_value: first })
    return finish(error, orgId)
  })
}

/**
 * "Testar resposta" (2.7): uma chamada de verdade, com o modelo do teste de agente, que conta no
 * consumo. Só Administrador(a).
 */
export async function testAiReply(renderedOrgId: string) {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { ok: false as const, error: refusal }
  const db = await createAuditedServerClient()
  if (!db || !(await isClinicAdmin(db, org.id))) {
    return { ok: false as const, error: 'forbidden' }
  }
  // O mesmo teto por hora do teste de chave: com chave própria o gasto não tem cota.
  const allowed = await db.rpc('allow_ai_key_test', { p_org: org.id })
  if (allowed.error || !allowed.data) {
    return { ok: false as const, error: allowed.error ? 'generic' : 'testLimit' }
  }
  const result = await callModelAsServer({
    organizationId: org.id,
    point: 'agent_preview',
    purpose: 'test',
    system: 'Responda em uma frase curta, no idioma da pergunta.',
    messages: [
      { role: 'user', content: 'Olá! Pode responder para confirmar que está a funcionar?' },
    ],
  })
  revalidatePath('/ia/provedores')
  return result.ok
    ? { ok: true as const, text: result.text }
    : { ok: false as const, error: result.reason }
}
