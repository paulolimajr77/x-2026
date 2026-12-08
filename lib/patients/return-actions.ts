'use server'
// Ações da tela "Precisam de retorno" (tarefa 1.13). Confere a clínica ativa e patients.edit,
// valida e grava pelas funções do banco. O alcance "só os meus" e o resto são da RLS, de novo.
// Erro do banco vira chave de patients.return.errors.*.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { todayIn } from '@/lib/dates'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import { isValidNextContact } from './return-queue'
import { readContactForm, readNextContactForm, type ReturnState } from './return-schema'

type DbError = { message: string; code?: string }

function dbKey(error: DbError, orgId: string): string {
  if (error.code === '42501') return 'forbidden'
  if (error.code === 'P0002') return 'patientNotFound'
  if (error.message.includes('invalid_day')) return 'invalidDay'
  logError(new Error(`retorno: ${error.code ?? ''} ${error.message}`), {
    route: 'pacientes',
    orgId,
  })
  return 'generic'
}

/** Clínica ativa (o id da tela só é comparado), permissão e o cliente que grava. */
async function writing({ org, refusal }: OrgForWrite) {
  if (!org) return { refusal: refusal as string }
  if (!(await checkPermission('patients.edit')).allowed) return { refusal: 'forbidden' }
  const client = await createAuditedServerClient()
  if (!client) return { refusal: 'forbidden' }
  return { refusal: null, org, client }
}

const refuse = (
  error: string | null,
  fieldErrors: ReturnState['fieldErrors'] = {},
): ReturnState => ({
  ok: false,
  error,
  fieldErrors,
})

function saved(): ReturnState {
  revalidatePath('/pacientes/retorno')
  return { ok: true, error: null, fieldErrors: {} }
}

/** Registra um contato feito com o paciente (canal e resultado opcional). */
export async function logContact(
  renderedOrgId: string,
  _previous: ReturnState,
  formData: FormData,
): Promise<ReturnState> {
  const ctx = await writing(await getOrgForWrite(renderedOrgId))
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  // Os campos o readContactForm valida (zod); aqui, que o envio é mesmo um formulário.
  if (!z.instanceof(FormData).safeParse(formData).success) return refuse('review')
  const form = readContactForm(formData)
  if (!form.ok) return refuse('review', form.fieldErrors)

  const { error } = await client.rpc('log_patient_contact', {
    p_org: org.id,
    p_patient_id: form.patientId,
    p_channel: form.channel,
    p_outcome: form.outcome,
  })
  return error ? refuse(dbKey(error, org.id)) : saved()
}

/** Marca o próximo contato (data de hoje ou futura; vazio limpa). */
export async function setNextContact(
  renderedOrgId: string,
  _previous: ReturnState,
  formData: FormData,
): Promise<ReturnState> {
  const ctx = await writing(await getOrgForWrite(renderedOrgId))
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  // Os campos o readNextContactForm valida (zod); aqui, que o envio é mesmo um formulário.
  if (!z.instanceof(FormData).safeParse(formData).success) return refuse('review')
  const form = readNextContactForm(formData)
  if (!form.ok) return refuse('review', form.fieldErrors)
  if (form.day !== null && !isValidNextContact(form.day, todayIn(org.timezone))) {
    return refuse('review', { day: 'invalidDay' })
  }

  const { error } = await client.rpc('set_patient_next_contact', {
    p_org: org.id,
    p_patient_id: form.patientId,
    p_day: form.day,
  })
  return error ? refuse(dbKey(error, org.id)) : saved()
}
