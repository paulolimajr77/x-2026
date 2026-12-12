// Molde das ações da plataforma: exige admin, valida e abre o cliente auditado. Sem 'use server':
// exportado daqui ele não vira ação chamável pelo navegador.
import 'server-only'
import type { z } from 'zod'
import { requirePlatformAdmin } from '@/lib/admin/guard'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'

export async function asPlatform<T, R>(
  input: z.ZodSafeParseResult<T>,
  work: (data: T, db: AppSupabaseClient) => Promise<R>,
): Promise<R | { ok: false; error: string }> {
  await requirePlatformAdmin()
  if (!input.success) return { ok: false, error: input.error.issues[0].message }
  const db = await createAuditedServerClient('support')
  return db ? work(input.data, db) : { ok: false, error: 'forbidden' }
}
