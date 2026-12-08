'use server'
// Ações de servidor das salas. Cada ação: confere a clínica ativa e clinic_settings.rooms_edit,
// valida com zod e grava com o contexto de auditoria assinado. A clínica vem de getOrgForWrite()
// (a ativa; o id da tela só é comparado), nunca do formulário; o banco confere de novo (RLS, unicidade do nome, capacidade 1–99).
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import {
  INITIAL_ROOM_STATE,
  mapRoomDbError,
  parseRoomForm,
  roomSchema,
  type RoomFormState,
} from './rooms'

const fail = (error: string, fieldErrors: Record<string, string> = {}): RoomFormState => ({
  ok: false,
  error,
  fieldErrors,
})

async function context(result: OrgForWrite) {
  if (!result.org) return result
  const permission = await checkPermission('clinic_settings.rooms_edit')
  return permission.allowed ? result : { org: null, refusal: 'forbidden' as const }
}

function dbFailure(error: { code?: string | null; message: string }, orgId: string): RoomFormState {
  const key = mapRoomDbError(error)
  if (key === 'nameTaken') return fail('invalidValue', { name: 'nameTaken' })
  if (key === 'generic') logError(error, { route: 'rooms', orgId })
  return fail(key)
}

function parse(parsed: ReturnType<typeof roomSchema.safeParse>) {
  if (parsed.success) return { data: parsed.data }
  const fieldErrors: Record<string, string> = {}
  for (const issue of parsed.error.issues) {
    const name = String(issue.path[0] ?? '')
    if (name && !(name in fieldErrors)) fieldErrors[name] = issue.message
  }
  return { errors: fail('invalidValue', fieldErrors) }
}

export async function createRoom(
  renderedOrgId: string,
  _: RoomFormState,
  form: FormData,
): Promise<RoomFormState> {
  const { org, refusal } = await context(await getOrgForWrite(renderedOrgId))
  if (!org) return fail(refusal)
  const { data, errors } = parse(roomSchema.safeParse(parseRoomForm(form)))
  if (!data) return errors
  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { error } = await client.from('rooms').insert({ ...data, organization_id: org.id })
  if (error) return dbFailure(error, org.id)
  revalidatePath('/configuracoes/salas')
  return { ...INITIAL_ROOM_STATE, ok: true }
}

export async function updateRoom(
  renderedOrgId: string,
  roomId: string,
  _: RoomFormState,
  form: FormData,
): Promise<RoomFormState> {
  const { org, refusal } = await context(await getOrgForWrite(renderedOrgId))
  if (!org) return fail(refusal)
  if (!z.uuid().safeParse(roomId).success) return fail('forbidden')
  const { data, errors } = parse(roomSchema.safeParse(parseRoomForm(form)))
  if (!data) return errors
  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { data: rows, error } = await client
    .from('rooms')
    .update(data)
    .eq('id', roomId)
    .eq('organization_id', org.id)
    .is('archived_at', null)
    .select('id')
  if (error) return dbFailure(error, org.id)
  // RLS ou filtro que não encontra a linha devolve 0 linhas, sem erro: é recusa.
  if (!rows || rows.length !== 1) return fail('forbidden')
  revalidatePath('/configuracoes/salas')
  return { ...INITIAL_ROOM_STATE, ok: true }
}

export async function archiveRoom(renderedOrgId: string, roomId: string): Promise<RoomFormState> {
  const { org, refusal } = await context(await getOrgForWrite(renderedOrgId))
  if (!org) return fail(refusal)
  if (!z.uuid().safeParse(roomId).success) return fail('forbidden')
  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { data: rows, error } = await client
    .from('rooms')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', roomId)
    .eq('organization_id', org.id)
    .is('archived_at', null)
    .select('id')
  if (error) return dbFailure(error, org.id)
  if (!rows || rows.length !== 1) return fail('forbidden')
  revalidatePath('/configuracoes/salas')
  return { ...INITIAL_ROOM_STATE, ok: true }
}
