'use server'
// Ações da IA incluída (2.6c): chaves e modelos que a plataforma dá a UMA clínica. Toda ação começa
// por requirePlatformAdmin (MFA, dentro do asPlatform) e o banco confere de novo. A chave nunca
// volta ao navegador.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { asPlatform } from '@/lib/admin/platform-action'
import { decryptSecret, encryptSecret } from '@/lib/crypto/aes-gcm'
import { logError } from '@/lib/observability/log-error'
import { readPlatformAiSecret } from '@/lib/supabase/ai-secrets'
import { parseAiBaseUrl } from '@/lib/ai/base-url'
import {
  AI_PROVIDERS,
  aiDbErrorKey,
  credentialSchema,
  includedKeyContext,
  isModelId,
  KEY_TEST_ERROR,
  optionalId,
  type AiActionResult,
} from '@/lib/ai/catalog'
import { AI_POINTS } from '@/lib/ai/points'
import { testProviderKey } from '@/lib/ai/test-key'

const fail = (error: string): AiActionResult => ({ ok: false, error })
const uuid = z.uuid('generic')
/** A clínica é escolha do admin da plataforma; que a chave é dela, o banco confere. */
const target = z.object({ orgId: uuid, id: uuid })

type DbError = { code?: string; message: string; details?: string | null }

function finish(error: DbError | null, orgId: string): AiActionResult {
  if (!error) {
    revalidatePath('/admin/ia')
    revalidatePath(`/admin/clinics/${orgId}`)
    return { ok: true }
  }
  const key = aiDbErrorKey(error)
  if (!key) logError(error.message, { route: 'admin-ai' })
  // A recusa de chave em uso diz onde ela está ('default' e ids de uso).
  const uses = key === 'credentialInUse' ? error.details?.split(',') : undefined
  return { ...fail(key ?? 'generic'), ...(uses && { uses }) }
}

export async function savePlatformAiCredential(orgId: string, _prev: unknown, fd: FormData) {
  const input = z
    .object({ orgId: uuid, fields: credentialSchema(parseAiBaseUrl) })
    .safeParse({ orgId, fields: Object.fromEntries(fd) })
  return asPlatform(input, async ({ orgId, fields }, db) => {
    const { label, provider, apiKey, baseUrl } = fields
    // O id entra no contexto da cifra: o da chave nova nasce aqui, antes de cifrar.
    const id = fields.id || crypto.randomUUID()
    let ciphertext: string | null = null
    try {
      if (apiKey) {
        const context = includedKeyContext(orgId, id)
        ciphertext = encryptSecret(apiKey, process.env.APP_ENCRYPTION_KEY ?? '', context)
      }
    } catch {
      return fail('encryptionKey')
    }
    const { error } = await db.rpc('platform_save_ai_credential', {
      p_org: orgId,
      p_id: id,
      p_label: label,
      p_provider: provider,
      p_ciphertext: ciphertext,
      p_last4: apiKey.slice(-4) || null,
      p_base_url: baseUrl,
    })
    return finish(error, orgId)
  })
}

export async function setPlatformAiCredentialEnabled(
  orgId: string,
  credentialId: string,
  enabled: boolean,
) {
  const input = target
    .extend({ enabled: z.boolean('generic') })
    .safeParse({ orgId, id: credentialId, enabled })
  return asPlatform(input, async (data, db) => {
    const { error } = await db.rpc('platform_set_ai_credential_enabled', {
      p_org: data.orgId,
      p_id: data.id,
      p_enabled: data.enabled,
    })
    return finish(error, data.orgId)
  })
}

export async function deletePlatformAiCredential(orgId: string, credentialId: string) {
  return asPlatform(target.safeParse({ orgId, id: credentialId }), async (data, db) => {
    const { error } = await db.rpc('platform_delete_ai_credential', {
      p_org: data.orgId,
      p_id: data.id,
    })
    return finish(error, data.orgId)
  })
}

export async function testPlatformAiCredential(orgId: string, credentialId: string) {
  return asPlatform(target.safeParse({ orgId, id: credentialId }), async (data, db) => {
    const secret = await readPlatformAiSecret(data.orgId, data.id)
    if (secret.error) return finish(secret.error, data.orgId)
    const row = secret.data?.[0]
    if (!row) return fail('credentialNotFound')
    const provider = z.enum(AI_PROVIDERS).parse(row.provider)
    let apiKey: string
    try {
      const context = includedKeyContext(data.orgId, data.id)
      const master = process.env.APP_ENCRYPTION_KEY ?? ''
      apiKey = decryptSecret(row.api_key_ciphertext, master, context)
    } catch {
      return fail('encryptionKey')
    }
    const test = await testProviderKey({ provider, apiKey, baseUrl: row.base_url })
    const recorded = await db.rpc('platform_record_ai_test', {
      p_org: data.orgId,
      p_id: data.id,
      p_status: test.status,
      p_models: test.models,
    })
    const result = finish(recorded.error, data.orgId)
    const refused = KEY_TEST_ERROR[test.status]
    return result.ok && refused ? fail(refused) : result
  })
}

/**
 * "Testar" do cadastro de clínica: a chave ainda não tem onde ser guardada. Só pede a lista de
 * modelos ao provedor; nada é gravado.
 */
export async function testUnsavedAiKey(raw: { provider: string; apiKey: string; baseUrl: string }) {
  const input = credentialSchema(parseAiBaseUrl).safeParse({ ...raw, label: '-' })
  return asPlatform(input, async ({ provider, apiKey, baseUrl }) => {
    if (!apiKey) return fail('keyRequired')
    const test = await testProviderKey({ provider, apiKey, baseUrl })
    const refused = KEY_TEST_ERROR[test.status]
    return refused ? fail(refused) : { ok: true as const, models: test.models }
  })
}

/** Uso vazio = modelo padrão da clínica; chave vazia remove. */
export async function setPlatformAiChoice(orgId: string, _prev: unknown, fd: FormData) {
  const input = z
    .object({
      orgId: uuid,
      point: z.enum([...AI_POINTS, ''], 'generic'),
      credentialId: optionalId,
      model: z.string('invalidModel').trim(),
    })
    .refine((v) => !v.credentialId || isModelId(v.model), 'invalidModel')
    .safeParse({ ...Object.fromEntries(fd), orgId })
  return asPlatform(input, async (data, db) => {
    const { error } = await db.rpc('platform_set_ai_choice', {
      p_org: data.orgId,
      p_point: data.point || null,
      p_credential: data.credentialId || null,
      p_model: data.model,
    })
    return finish(error, data.orgId)
  })
}
