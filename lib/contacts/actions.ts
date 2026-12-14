'use server'
// Quem é a pessoa da conversa (2.5). A clínica é a ativa (getOrgForWrite); as regras (candidato,
// paciente visível, permissão) valem dentro das funções do banco.
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { getOrgForWrite } from '@/lib/tenancy/write-org'

export type ContactActionResult = {
  ok: boolean
  /** Chave de contacts.errors. */
  error?: string
}

const DB_ERRORS: Record<string, string> = {
  subject_not_candidate: 'subjectNotCandidate',
  conversation_not_found: 'conversationNotFound',
  contact_not_found: 'contactNotFound',
  patient_not_found: 'patientNotFound',
}

const id = z.guid('generic')
const link = z.object({ contactId: id, patientId: id })
const subject = z.object({ conversationId: id, patientId: id.nullable() })

const fail = (error: string): ContactActionResult => ({ ok: false, error })

async function asClinic<T>(
  renderedOrgId: string,
  permissions: PermissionKey[],
  input: z.ZodSafeParseResult<T>,
  work: (
    data: T,
    db: AppSupabaseClient,
    orgId: string,
  ) => PromiseLike<{ error: { code?: string; message: string } | null }>,
): Promise<ContactActionResult> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
  if (!input.success) return fail('generic')
  for (const permission of permissions) {
    if (!(await checkPermission(permission)).allowed) return fail('forbidden')
  }
  const db = await createAuditedServerClient()
  if (!db) return fail('forbidden')
  const { error } = await work(input.data, db, org.id)
  if (!error) return { ok: true }
  if (error.code === '42501') return fail('forbidden')
  const key = DB_ERRORS[error.message]
  if (!key) logError(error.message, { route: 'contacts', orgId: org.id })
  return fail(key ?? 'generic')
}

export async function setConversationSubject(
  renderedOrgId: string,
  conversationId: string,
  patientId: string | null,
) {
  const input = subject.safeParse({ conversationId, patientId })
  return asClinic(renderedOrgId, ['ai_channels.conversations_reply'], input, (data, db, orgId) =>
    db.rpc('set_conversation_subject', {
      p_org: orgId,
      p_conversation_id: data.conversationId,
      p_patient_id: data.patientId,
    }),
  )
}

const LINK: PermissionKey[] = ['ai_channels.conversations_reply', 'patients.edit']

export async function linkContactPatient(
  renderedOrgId: string,
  contactId: string,
  patientId: string,
) {
  const input = link.safeParse({ contactId, patientId })
  return asClinic(renderedOrgId, LINK, input, (data, db, orgId) =>
    db.rpc('link_contact_patient', {
      p_org: orgId,
      p_contact_id: data.contactId,
      p_patient_id: data.patientId,
    }),
  )
}

export async function unlinkContactPatient(
  renderedOrgId: string,
  contactId: string,
  patientId: string,
) {
  const input = link.safeParse({ contactId, patientId })
  return asClinic(renderedOrgId, LINK, input, (data, db, orgId) =>
    db.rpc('unlink_contact_patient', {
      p_org: orgId,
      p_contact_id: data.contactId,
      p_patient_id: data.patientId,
    }),
  )
}
