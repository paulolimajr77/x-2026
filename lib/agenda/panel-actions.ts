'use server'
// Painel do atendimento (doc 12 §29b): ver, trocar a situação, atribuir o responsável pela venda e
// excluir.
import { getTranslations } from 'next-intl/server'
import { z } from 'zod'
import { checkPermission, getMyPermissions } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { allowed, dbKey, done, INSTANT, no, writing, type PanelResult } from './action-helpers'
import { loadAppointmentDetail, type AppointmentDetail } from './detail'
import { cancelChoiceSchema, PICKABLE_STATUSES } from './schema'
import { cleanNote, needsReason } from './status-reason'

/** O que o painel mostra. Só lê. */
export async function getAppointmentDetail(
  renderedOrgId: string,
  appointmentId: string,
): Promise<{ ok: boolean; error: string | null; detail: AppointmentDetail | null }> {
  const none = (error: string) => ({ ok: false, error, detail: null })
  const ctx = await allowed(await getOrgForWrite(renderedOrgId), 'agenda.view')
  if (ctx.refusal !== null) return none(ctx.refusal)
  if (!z.uuid().safeParse(appointmentId).success) return none('appointmentNotFound')
  const client = await createSupabaseServerClient()
  const user = await getSessionUser()
  if (!client || !user) return none('forbidden')
  try {
    const [grants, t] = await Promise.all([getMyPermissions(), getTranslations('agenda.unknown')])
    const detail = await loadAppointmentDetail(client, ctx.org, user.id, grants, appointmentId, {
      patient: t('patient'),
      professional: t('professional'),
      service: t('service'),
    })
    return detail ? { ok: true, error: null, detail } : none('appointmentNotFound')
  } catch (error) {
    logError(error, { route: 'getAppointmentDetail', orgId: ctx.org.id })
    return none('generic')
  }
}

/**
 * Agendado, Realizado, Desmarcado ou Falta. Desmarcado e Falta levam o motivo (e a observação
 * opcional). Desmarcado leva também quem pediu e, se perdoar a perda, a justificativa (1.34). O
 * nível, o alcance, a validade do motivo, o perdão e a marca de fora do prazo são do banco.
 */
export async function setAppointmentStatus(
  renderedOrgId: string,
  appointmentId: string,
  status: string,
  reason?: {
    reasonId: string
    note: string
    requestedBy?: 'patient' | 'clinic'
    waiverNote?: string | null
  },
): Promise<PanelResult> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.change_status',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (!(PICKABLE_STATUSES as readonly string[]).includes(status)) return no('invalidValue')
  let reasonId: string | null = null
  let note: string | null = null
  if (needsReason(status)) {
    if (!reason?.reasonId) return no('reasonRequired')
    if (!z.uuid().safeParse(reason.reasonId).success) return no('reasonInvalid')
    const cleaned = cleanNote(String(reason.note ?? ''))
    if (cleaned === undefined) return no('invalidValue')
    reasonId = reason.reasonId
    note = cleaned
  }
  const choice = cancelChoiceSchema.safeParse(status === 'cancelled' ? reason : {})
  if (!choice.success) {
    const waiver = choice.error.issues[0].path[0] === 'waiverNote'
    return no(waiver ? 'invalidWaiverNote' : 'cancelRequesterRequired')
  }
  const { error } = await ctx.client.rpc('set_appointment_status', {
    p_org: ctx.org.id,
    p_id: appointmentId,
    p_status: status,
    p_reason_id: reasonId,
    p_note: note,
    p_requested_by: choice.data.requestedBy,
    p_waiver_note: choice.data.waiverNote,
  })
  return error ? no(dbKey(error, ctx.org.id)) : done()
}

const reasonText = z.string().trim().min(5).max(200)

/**
 * "Confirmar sem pagamento" (1.35): a pré-marcação vira Agendada pela exceção. Só com a permissão
 * "Marcar sem pagamento" e a justificativa (5 a 200); o banco confere de novo e grava quem usou.
 * Recebendo o sinal (ou o cheio) pelo "Receber", é o banco que confirma, sem esta ação.
 */
export async function confirmWithoutPayment(
  renderedOrgId: string,
  appointmentId: string,
  seenUpdatedAt: string,
  note: string,
): Promise<PanelResult> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.change_status',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (!INSTANT.test(seenUpdatedAt)) return no('appointmentChanged')
  const parsed = reasonText.safeParse(note)
  if (!parsed.success) return no('invalidPaymentNote')
  if (!(await checkPermission('agenda.book_without_payment')).allowed) {
    return no('bookWithoutPaymentNotAllowed')
  }
  const { data, error } = await ctx.client
    .from('appointments')
    .update({ status: 'scheduled', booked_without_payment_note: parsed.data })
    .eq('id', appointmentId)
    .eq('organization_id', ctx.org.id)
    .eq('status', 'pending_payment')
    .eq('updated_at', seenUpdatedAt)
    .select('id')
  if (error) return no(dbKey(error, ctx.org.id))
  return data?.length === 1 ? done() : no('appointmentChanged')
}

const reasonChange = z.object({ appointmentId: z.string(), reasonId: z.string(), note: z.string() })

/**
 * "Trocar motivo" (1.36-i) de Falta ou Desmarcado: troca só o motivo e a observação. A situação, a
 * cobrança e o preço não mudam; o banco confere a situação e o motivo, e o registro fica no gatilho.
 */
export async function changeAppointmentStatusReason(
  renderedOrgId: string,
  input: { appointmentId: string; reasonId: string; note: string },
): Promise<PanelResult> {
  const parsed = reasonChange.safeParse(input)
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.edit',
    parsed.success && z.uuid().safeParse(parsed.data.appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (!parsed.success) return no('appointmentNotFound')
  const { appointmentId, reasonId, note } = parsed.data
  if (!reasonId) return no('reasonRequired')
  if (!z.uuid().safeParse(reasonId).success) return no('reasonInvalid')
  const cleaned = cleanNote(note)
  if (cleaned === undefined) return no('invalidValue')
  const { error } = await ctx.client.rpc('change_appointment_status_reason', {
    p_org: ctx.org.id,
    p_appointment: appointmentId,
    p_reason: reasonId,
    p_note: cleaned,
  })
  // O banco devolve exatamente `not_found` (atendimento de outra clínica ou inexistente).
  if (error?.message === 'not_found') return no('appointmentNotFound')
  return error ? no(dbKey(error, ctx.org.id)) : done()
}

/** "Atribuir responsável pela venda": quem recebe a comissão de venda. */
export async function setAppointmentSalesOwner(
  renderedOrgId: string,
  appointmentId: string,
  seenUpdatedAt: string,
  ownerId: string | null,
): Promise<PanelResult> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.edit',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (!z.uuid().nullable().safeParse(ownerId).success) return no('invalidOwner')
  if (!INSTANT.test(seenUpdatedAt)) return no('appointmentChanged')
  const { data, error } = await ctx.client
    .from('appointments')
    .update({ sales_owner_user_id: ownerId })
    .eq('id', appointmentId)
    .eq('organization_id', ctx.org.id)
    .eq('updated_at', seenUpdatedAt)
    .select('id')
  if (error) return no(dbKey(error, ctx.org.id))
  return data?.length === 1 ? done() : no('appointmentChanged')
}

/**
 * Exclui o atendimento e o lançamento pendente dele. Com a cobrança paga o banco recusa; de
 * atendimento Realizado, o banco exige o motivo (5 a 200), que fica no registro de atividades.
 */
export async function deleteAppointment(
  renderedOrgId: string,
  appointmentId: string,
  seenUpdatedAt: string,
  reason?: string,
): Promise<PanelResult> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.delete',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (!INSTANT.test(seenUpdatedAt)) return no('appointmentChanged')
  const trimmed = reason?.trim() || null
  if (trimmed !== null && !reasonText.safeParse(trimmed).success) return no('invalidReason')
  const { data, error } = await ctx.client.rpc('delete_appointment', {
    p_org: ctx.org.id,
    p_appointment_id: appointmentId,
    p_seen_updated_at: seenUpdatedAt,
    // O banco aceita nulo (decide se a situação exige motivo); o tipo gerado não marca como nulável.
    p_reason: trimmed as string,
  })
  if (error) return no(dbKey(error, ctx.org.id))
  return data ? done() : no('appointmentChanged')
}
