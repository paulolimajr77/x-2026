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
import { AI_POINTS, POINTS, type AiPoint } from '@/lib/ai/points'
import { testProviderKey } from '@/lib/ai/test-key'
import { verifyModel, type ModelCheck } from '@/lib/ai/verify-model'
import { parseUsdPerMtok } from '@/lib/money'
import type { AppSupabaseClient } from '@/lib/supabase/types'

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

/** A chave incluída aberta (fica no servidor), ou a recusa pronta. */
async function openIncludedKey(orgId: string, id: string) {
  const secret = await readPlatformAiSecret(orgId, id)
  if (secret.error) return { failure: finish(secret.error, orgId) }
  const row = secret.data?.[0]
  if (!row) return { failure: fail('credentialNotFound') }
  const provider = z.enum(AI_PROVIDERS).parse(row.provider)
  try {
    const context = includedKeyContext(orgId, id)
    const master = process.env.APP_ENCRYPTION_KEY ?? ''
    const apiKey = decryptSecret(row.api_key_ciphertext, master, context)
    return { key: { provider, apiKey, baseUrl: row.base_url } }
  } catch {
    return { failure: fail('encryptionKey') }
  }
}

export async function testPlatformAiCredential(orgId: string, credentialId: string) {
  return asPlatform(target.safeParse({ orgId, id: credentialId }), async (data, db) => {
    const opened = await openIncludedKey(data.orgId, data.id)
    if (!opened.key) return opened.failure
    const test = await testProviderKey(opened.key)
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

const CHECK_ERROR: Record<Exclude<ModelCheck, 'ok'>, string> = {
  invalid_key: 'invalidKey',
  rate_limited: 'rateLimited',
  no_tools: 'noTools',
  unreachable: 'unreachable',
}
const VERIFY_TIMEOUT_MS = 15_000

/**
 * Antes de gravar a escolha: o modelo tem de ter preço (a cota é em dinheiro) e, fora dos usos
 * especialistas, responder a uma chamada curta com uma ferramenta.
 */
async function checkIncludedModel(
  db: AppSupabaseClient,
  choice: { orgId: string; point: AiPoint | ''; credentialId: string; model: string },
): Promise<{ verified: boolean } | { failure: AiActionResult }> {
  const opened = await openIncludedKey(choice.orgId, choice.credentialId)
  if (!opened.key) return { failure: opened.failure }
  const prices = await db.rpc('platform_list_ai_prices')
  if (prices.error) return { failure: finish(prices.error, choice.orgId) }
  const { provider } = opened.key
  const priced = prices.data?.some((p) => p.provider === provider && p.model === choice.model)
  if (!priced) return { failure: fail('priceRequired') }
  if (choice.point && POINTS[choice.point].specialist) return { verified: false }
  const check = await verifyModel(
    { ...opened.key, model: choice.model },
    { timeoutMs: VERIFY_TIMEOUT_MS },
  )
  return check === 'ok' ? { verified: true } : { failure: fail(CHECK_ERROR[check]) }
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
    let verified = false
    if (data.credentialId) {
      const checked = await checkIncludedModel(db, data)
      if ('failure' in checked) return checked.failure
      verified = checked.verified
    }
    const { error } = await db.rpc('platform_set_ai_choice', {
      p_org: data.orgId,
      p_point: data.point || null,
      p_credential: data.credentialId || null,
      p_model: data.model,
      p_verified: verified,
    })
    return finish(error, data.orgId)
  })
}

const usd = z
  .string('invalidPrice')
  .transform(parseUsdPerMtok)
  .refine((v) => v !== null, 'invalidPrice')
/** Campo que pode ficar em branco. */
const optionalUsd = z.union([z.literal('').transform(() => null), usd]).default(null)
/** Tokens com ou sem separador de milhar ("200.000" é duzentos mil, nunca 200). Vazio: sem faixa. */
const tokens = z
  .string('invalidThreshold')
  .trim()
  .transform((v) =>
    v === '' ? null : /^(\d+|\d{1,3}([. ]\d{3})+)$/.test(v) ? Number(v.replace(/[. ]/g, '')) : 0,
  )
  .refine((v) => v === null || (v > 0 && v <= 2_147_483_647), 'invalidThreshold')
const priceKey = z.object({
  provider: z.enum(AI_PROVIDERS, 'generic'),
  model: z.string('invalidModel').trim().refine(isModelId, 'invalidModel'),
})

export async function savePlatformAiPrice(_prev: unknown, fd: FormData) {
  const input = priceKey
    .extend({
      input: usd,
      output: usd,
      cached: optionalUsd,
      longThreshold: tokens.default(null),
      longInput: optionalUsd,
      longOutput: optionalUsd,
      longCached: optionalUsd,
    })
    // A faixa longa é tudo ou nada (o preço de cache dela é opcional).
    .refine(
      (v) =>
        (v.longThreshold === null) === (v.longInput === null) &&
        (v.longThreshold === null) === (v.longOutput === null) &&
        (v.longThreshold !== null || v.longCached === null),
      'longTierIncomplete',
    )
    .safeParse(Object.fromEntries(fd))
  return asPlatform(input, async (data, db) => {
    const { error } = await db.rpc('platform_set_ai_price', {
      p_provider: data.provider,
      p_model: data.model,
      p_input: data.input,
      p_output: data.output,
      p_cached: data.cached,
      p_long_threshold: data.longThreshold,
      p_long_input: data.longInput,
      p_long_output: data.longOutput,
      p_long_cached: data.longCached,
    })
    return finishPrice(error)
  })
}

export async function deletePlatformAiPrice(provider: string, model: string) {
  return asPlatform(priceKey.safeParse({ provider, model }), async (data, db) => {
    const { error } = await db.rpc('platform_delete_ai_price', {
      p_provider: data.provider,
      p_model: data.model,
    })
    return finishPrice(error)
  })
}

function finishPrice(error: DbError | null): AiActionResult {
  if (error) {
    logError(error.message, { route: 'admin-ai' })
    return fail('generic')
  }
  revalidatePath('/admin/ia')
  return { ok: true }
}
