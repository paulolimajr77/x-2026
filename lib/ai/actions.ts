'use server'
// Ações de Configurações › Inteligência artificial (2.6). A clínica é a ativa (getOrgForWrite) e
// o banco confere de novo: chaves só o Administrador(a). A chave chega em texto puro só em
// saveAiCredential, é cifrada aqui e nunca volta ao navegador.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { decryptSecret, encryptSecret } from '@/lib/crypto/aes-gcm'
import { logError } from '@/lib/observability/log-error'
import { readAiSecret } from '@/lib/supabase/ai-secrets'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { parseAiBaseUrl } from './base-url'
import {
  AI_POINTS,
  AI_PROVIDERS,
  aiDbErrorKey,
  credentialSchema,
  isModelId,
  KEY_TEST_ERROR,
  orgKeyContext,
  providerServes,
  type AiActionResult,
} from './catalog'
import { testProviderKey } from './test-key'

const fail = (error: string): AiActionResult => ({ ok: false, error })

const provider = z.enum(AI_PROVIDERS, 'generic')
const point = z.enum(AI_POINTS, 'generic')

function finish(error: { code?: string; message: string } | null, orgId: string): AiActionResult {
  if (!error) {
    revalidatePath('/configuracoes/ia')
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
    async ({ provider, apiKey, baseUrl }, db, orgId) => {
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
  providerId: string,
  enabled: boolean,
) {
  const input = z
    .object({ provider, enabled: z.boolean('generic') })
    .safeParse({ provider: providerId, enabled })
  return asClinic(renderedOrgId, 'ai_channels.agents_view', input, async (data, db, orgId) => {
    const { error } = await db.rpc('set_ai_credential_enabled', {
      p_org: orgId,
      p_provider: data.provider,
      p_enabled: data.enabled,
    })
    return finish(error, orgId)
  })
}

export async function deleteAiCredential(renderedOrgId: string, providerId: string) {
  const input = provider.safeParse(providerId)
  return asClinic(renderedOrgId, 'ai_channels.agents_view', input, async (name, db, orgId) => {
    const { error } = await db.rpc('delete_ai_credential', { p_org: orgId, p_provider: name })
    return finish(error, orgId)
  })
}

export async function testAiCredential(renderedOrgId: string, providerId: string) {
  const input = provider.safeParse(providerId)
  return asClinic(renderedOrgId, 'ai_channels.agents_view', input, async (name, db, orgId) => {
    // Com a sessão da pessoa: é o que prova que ela é Administrador(a), ANTES do service_role.
    const allowed = await db.rpc('allow_ai_key_test', { p_org: orgId })
    if (allowed.error) return finish(allowed.error, orgId)
    if (!allowed.data) return fail('testLimit')
    const secret = await readAiSecret(orgId, name)
    if (secret.error) return finish(secret.error, orgId)
    const row = secret.data?.[0]
    if (!row) return fail('credentialNotFound')
    let apiKey: string
    try {
      const context = orgKeyContext(orgId, name)
      const master = process.env.APP_ENCRYPTION_KEY ?? ''
      apiKey = decryptSecret(row.api_key_ciphertext, master, context)
    } catch {
      return fail('encryptionKey')
    }
    const status = await testProviderKey({ provider: name, apiKey, baseUrl: row.base_url })
    const recorded = await db.rpc('record_ai_credential_test', {
      p_org: orgId,
      p_provider: name,
      p_status: status,
    })
    const result = finish(recorded.error, orgId)
    const refused = KEY_TEST_ERROR[status]
    return result.ok && refused ? fail(refused) : result
  })
}

export async function setAiPointModel(renderedOrgId: string, _prev: unknown, fd: FormData) {
  const input = z
    .object({ point, provider, model: z.string().trim().refine(isModelId, 'invalidModel') })
    .refine((v) => providerServes(v.point, v.provider), 'invalidModel')
    .safeParse(Object.fromEntries(fd))
  return asClinic(renderedOrgId, 'ai_channels.agents_edit', input, async (data, db, orgId) => {
    const { error } = await db.rpc('set_ai_point_model', {
      p_org: orgId,
      p_point: data.point,
      p_provider: data.provider,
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
