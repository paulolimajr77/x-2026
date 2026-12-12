'use server'
// Proteção de envio e pausa programada (2.2b). Só o administrador da clínica ativa; o banco
// confere de novo dentro de cada função.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { toUtc } from '@/lib/agenda/time'
import { logError } from '@/lib/observability/log-error'
import { isClinicAdmin } from '@/lib/roles/admin'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import type { ChannelActionResult } from './actions'
import { protectionSchema, type Protection } from './pacing'

const DB_ERRORS = new Set([
  'invalid_protection',
  'invalid_pause',
  'pause_not_found',
  'channel_not_found',
  'forbidden',
])

const id = z.guid()
// datetime-local; a data e a hora em si são conferidas por toUtc.
const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
const fail = (error: string): ChannelActionResult => ({ ok: false, error })

async function asClinicAdmin<T>(
  renderedOrgId: string,
  input: z.ZodSafeParseResult<T>,
  invalid: string,
  write: (
    data: T,
    db: AppSupabaseClient,
    org: ActiveOrg,
  ) => PromiseLike<{ error: { message: string } | null }>,
): Promise<ChannelActionResult> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
  const db = await createAuditedServerClient()
  if (!db || !(await isClinicAdmin(db, org.id))) return fail('forbidden')
  if (!input.success) return fail(invalid)
  let pending
  try {
    pending = write(input.data, db, org)
  } catch {
    // Só a conversão de hora lança aqui (dia inexistente, hora que o fuso pulou).
    return fail(invalid)
  }
  const { error } = await pending
  if (error) {
    if (DB_ERRORS.has(error.message)) return fail(error.message)
    logError(error.message, { route: 'channels', orgId: org.id })
    return fail('generic')
  }
  revalidatePath('/ia/canais')
  return { ok: true }
}

/** Substitui a proteção inteira; {} volta ao padrão. */
export async function saveChannelProtection(
  renderedOrgId: string,
  channelId: string,
  protection: Partial<Protection>,
) {
  const input = z
    .object({ channelId: id, protection: protectionSchema })
    .safeParse({ channelId, protection })
  return asClinicAdmin(renderedOrgId, input, 'invalid_protection', (data, db, org) =>
    db.rpc('set_channel_protection', {
      p_org: org.id,
      p_channel_id: data.channelId,
      p_protection: data.protection,
    }),
  )
}

/** Início e fim são a hora de parede da clínica; vão para o banco em UTC. */
export async function scheduleChannelPause(
  renderedOrgId: string,
  startsLocal: string,
  endsLocal: string,
) {
  const input = z
    .object({ starts: localDateTime, ends: localDateTime })
    .safeParse({ starts: startsLocal, ends: endsLocal })
  return asClinicAdmin(renderedOrgId, input, 'invalid_pause', (data, db, org) => {
    const instant = (local: string) =>
      toUtc(local.slice(0, 10), local.slice(11), org.timezone).toISOString()
    return db.rpc('schedule_channel_pause', {
      p_org: org.id,
      p_starts_at: instant(data.starts),
      p_ends_at: instant(data.ends),
    })
  })
}

export async function cancelChannelPause(renderedOrgId: string, pauseId: string) {
  const input = id.safeParse(pauseId)
  return asClinicAdmin(renderedOrgId, input, 'pause_not_found', (pause, db, org) =>
    db.rpc('cancel_channel_pause', { p_org: org.id, p_pause_id: pause }),
  )
}
