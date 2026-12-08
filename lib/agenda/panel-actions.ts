'use server'
// Painel do atendimento (doc 12 §29b): ver, trocar a situação, atribuir o responsável pela venda e
// excluir.
import { getTranslations } from 'next-intl/server'
import { z } from 'zod'
import { getMyPermissions } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { allowed, dbKey, done, INSTANT, no, writing, type PanelResult } from './action-helpers'
import { loadAppointmentDetail, type AppointmentDetail } from './detail'
import { APPOINTMENT_STATUSES } from './schema'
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
 * opcional). O nível, o alcance e a validade do motivo são do banco.
 */
export async function setAppointmentStatus(
  renderedOrgId: string,
  appointmentId: string,
  status: string,
  reason?: { reasonId: string; note: string },
): Promise<PanelResult> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.change_status',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (!(APPOINTMENT_STATUSES as readonly string[]).includes(status)) return no('invalidValue')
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
  const { error } = await ctx.client.rpc('set_appointment_status', {
    p_org: ctx.org.id,
    p_id: appointmentId,
    p_status: status,
    p_reason_id: reasonId,
    p_note: note,
  })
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

/** Exclui o atendimento e o lançamento pendente dele. Com a cobrança paga o banco recusa. */
export async function deleteAppointment(
  renderedOrgId: string,
  appointmentId: string,
  seenUpdatedAt: string,
): Promise<PanelResult> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.delete',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (!INSTANT.test(seenUpdatedAt)) return no('appointmentChanged')
  const { data, error } = await ctx.client
    .from('appointments')
    .delete()
    .eq('id', appointmentId)
    .eq('organization_id', ctx.org.id)
    .eq('updated_at', seenUpdatedAt)
    .select('id')
  if (error) return no(dbKey(error, ctx.org.id))
  return data?.length === 1 ? done() : no('appointmentChanged')
}
