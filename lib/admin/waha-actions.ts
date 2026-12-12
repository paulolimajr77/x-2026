'use server'
// Ações da tela /admin/waha (2.2): servidores WAHA da plataforma. Toda ação começa por
// requirePlatformAdmin (MFA) e o banco confere de novo. A chave nunca volta ao navegador.
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requirePlatformAdmin } from '@/lib/admin/guard'
import { encryptSecret } from '@/lib/crypto/aes-gcm'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'

export type WahaActionResult = { ok: boolean; error?: string }

const DB_ERRORS: Record<string, string> = {
  key_required: 'keyRequired',
  server_in_use: 'serverInUse',
}

const fail = (error: string): WahaActionResult => ({ ok: false, error })

function finish(error: { message: string } | null): WahaActionResult {
  if (!error) {
    revalidatePath('/admin/waha')
    return { ok: true }
  }
  const key = DB_ERRORS[error.message]
  if (!key) logError(error.message, { route: 'admin-waha' })
  return fail(key ?? 'generic')
}

async function asPlatform<T>(
  input: z.ZodSafeParseResult<T>,
  work: (data: T, db: AppSupabaseClient) => Promise<WahaActionResult>,
): Promise<WahaActionResult> {
  await requirePlatformAdmin()
  if (!input.success) return fail(input.error.issues[0].message)
  const db = await createAuditedServerClient('support')
  return db ? work(input.data, db) : fail('forbidden')
}

const serverSchema = z.object({
  // Vazio = servidor novo.
  id: z.union([z.literal(''), z.guid()], 'generic').default(''),
  name: z.string('invalidName').trim().min(1, 'invalidName').max(80, 'invalidName'),
  baseUrl: z
    .string('invalidUrl')
    .trim()
    .max(200, 'invalidUrl')
    .regex(/^https?:\/\/\S+$/, 'invalidUrl'),
  apiKey: z
    .string()
    .trim()
    .regex(/^$|^[\x21-\x7e]{8,512}$/, 'invalidKey')
    .default(''),
  maxSessions: z.coerce.number('invalidMax').int('invalidMax').min(1, 'invalidMax').max(500, {
    error: 'invalidMax',
  }),
  enabled: z.literal('on').optional(),
  signs: z.literal('on').optional(),
})

export async function saveWahaServer(_prev: unknown, fd: FormData) {
  return asPlatform(serverSchema.safeParse(Object.fromEntries(fd)), async (data, db) => {
    // O id nasce aqui porque faz parte do contexto da cifra.
    const id = data.id || randomUUID()
    let ciphertext: string | null = null
    try {
      if (data.apiKey) {
        ciphertext = encryptSecret(data.apiKey, process.env.APP_ENCRYPTION_KEY ?? '', `waha:${id}`)
      }
    } catch {
      return fail('encryptionKey')
    }
    const { error } = await db.rpc('platform_save_waha_server', {
      p_id: id,
      p_name: data.name,
      p_base_url: data.baseUrl,
      p_ciphertext: ciphertext,
      p_last4: data.apiKey.slice(-4),
      p_max_sessions: data.maxSessions,
      p_engine: 'NOWEB',
      p_enabled: data.enabled === 'on',
      p_signs: data.signs === 'on',
    })
    return finish(error)
  })
}

export async function deleteWahaServer(serverId: string) {
  return asPlatform(z.guid('generic').safeParse(serverId), async (id, db) => {
    const { error } = await db.rpc('platform_delete_waha_server', { p_id: id })
    return finish(error)
  })
}
