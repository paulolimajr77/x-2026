'use server'
// Ações da tela /admin/ia (2.6): chaves e modelo padrão da plataforma. Toda ação começa por
// requirePlatformAdmin (MFA) e o banco confere de novo. A chave nunca volta ao navegador.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requirePlatformAdmin } from '@/lib/admin/guard'
import { decryptSecret, encryptSecret } from '@/lib/crypto/aes-gcm'
import { logError } from '@/lib/observability/log-error'
import { readPlatformAiSecret } from '@/lib/supabase/ai-secrets'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { parseAiBaseUrl } from '@/lib/ai/base-url'
import {
  AI_POINTS,
  AI_PROVIDERS,
  aiDbErrorKey,
  credentialSchema,
  isModelId,
  KEY_TEST_ERROR,
  platformKeyContext,
  providerServes,
  type AiActionResult,
} from '@/lib/ai/catalog'
import { testProviderKey } from '@/lib/ai/test-key'

const fail = (error: string): AiActionResult => ({ ok: false, error })
const provider = z.enum(AI_PROVIDERS, 'generic')

function finish(error: { code?: string; message: string } | null): AiActionResult {
  if (!error) {
    revalidatePath('/admin/ia')
    return { ok: true }
  }
  const key = aiDbErrorKey(error)
  if (!key) logError(error.message, { route: 'admin-ai' })
  return fail(key ?? 'generic')
}

async function asPlatform<T>(
  input: z.ZodSafeParseResult<T>,
  work: (data: T, db: AppSupabaseClient) => Promise<AiActionResult>,
): Promise<AiActionResult> {
  await requirePlatformAdmin()
  if (!input.success) return fail(input.error.issues[0].message)
  const db = await createAuditedServerClient('support')
  return db ? work(input.data, db) : fail('forbidden')
}

export async function savePlatformAiCredential(_prev: unknown, fd: FormData) {
  return asPlatform(
    credentialSchema(parseAiBaseUrl).safeParse(Object.fromEntries(fd)),
    async ({ provider, apiKey, baseUrl }, db) => {
      let ciphertext: string | null = null
      try {
        if (apiKey) {
          const context = platformKeyContext(provider)
          ciphertext = encryptSecret(apiKey, process.env.APP_ENCRYPTION_KEY ?? '', context)
        }
      } catch {
        return fail('encryptionKey')
      }
      const { error } = await db.rpc('platform_set_ai_credential', {
        p_provider: provider,
        p_ciphertext: ciphertext,
        p_last4: apiKey.slice(-4) || null,
        p_base_url: baseUrl,
      })
      return finish(error)
    },
  )
}

export async function deletePlatformAiCredential(providerId: string) {
  return asPlatform(provider.safeParse(providerId), async (name, db) => {
    const { error } = await db.rpc('platform_delete_ai_credential', { p_provider: name })
    return finish(error)
  })
}

export async function testPlatformAiCredential(providerId: string) {
  return asPlatform(provider.safeParse(providerId), async (name) => {
    const secret = await readPlatformAiSecret(name)
    if (secret.error) return finish(secret.error)
    const row = secret.data?.[0]
    if (!row) return fail('credentialNotFound')
    let apiKey: string
    try {
      const master = process.env.APP_ENCRYPTION_KEY ?? ''
      apiKey = decryptSecret(row.api_key_ciphertext, master, platformKeyContext(name))
    } catch {
      return fail('encryptionKey')
    }
    const status = await testProviderKey({ provider: name, apiKey, baseUrl: row.base_url })
    const refused = KEY_TEST_ERROR[status]
    return refused ? fail(refused) : { ok: true }
  })
}

export async function savePlatformAiDefault(_prev: unknown, fd: FormData) {
  const input = z
    .object({
      point: z.enum(AI_POINTS, 'generic'),
      // Vazio remove o padrão do uso.
      provider: z.enum([...AI_PROVIDERS, ''], 'generic'),
      model: z.string().trim().default(''),
    })
    .refine(
      (v) => !v.provider || (isModelId(v.model) && providerServes(v.point, v.provider)),
      'invalidModel',
    )
    .safeParse(Object.fromEntries(fd))
  return asPlatform(input, async (data, db) => {
    const { error } = await db.rpc('platform_set_ai_point_default', {
      p_point: data.point,
      p_provider: data.provider || null,
      p_model: data.provider ? data.model : null,
    })
    return finish(error)
  })
}
