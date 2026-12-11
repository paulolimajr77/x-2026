'use server'
// Ações de servidor do horário de atendimento do profissional (1.45): clínica ativa
// (getOrgForWrite) -> permissão professional_hours_edit -> parse -> RPC. O banco confere de novo.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import { parseProfessionalHoursForm, type HoursFormState } from './hours'

const fail = (error: string, fieldErrors: Record<string, string> = {}): HoursFormState => ({
  ok: false,
  error,
  fieldErrors,
})

// Mensagem do banco -> chave de team.hours.errors.*. Desconhecido vira 'generic' e é registrado.
const DB_ERRORS: Record<string, string> = {
  forbidden: 'forbidden',
  not_health_professional: 'notHealthProfessional',
  invalid_period: 'invalidValue',
  periods_overlap: 'periodsOverlap',
  too_many_periods: 'tooManyPeriods',
}

async function context({ org, refusal }: OrgForWrite) {
  if (!org) return { fail: fail(refusal) }
  if (!(await checkPermission('clinic_settings.professional_hours_edit')).allowed) {
    return { fail: fail('forbidden') }
  }
  const client = await createAuditedServerClient()
  return client ? { org, client } : { fail: fail('forbidden') }
}

function finish(error: { message: string } | null, orgId: string): HoursFormState {
  if (!error) {
    revalidatePath('/configuracoes/equipe')
    revalidatePath('/agenda')
    return { ok: true, error: null, fieldErrors: {} }
  }
  const known = DB_ERRORS[error.message]
  if (known) return fail(known)
  logError(error, { route: '/configuracoes/equipe', orgId })
  return fail('generic')
}

/** Liga (se estava desligado) e grava a semana inteira do profissional. */
export async function saveProfessionalHours(
  renderedOrgId: string,
  userId: string,
  _: HoursFormState,
  form: FormData,
): Promise<HoursFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId))
  if (ctx.fail) return ctx.fail
  if (!z.uuid().safeParse(userId).success || !z.instanceof(FormData).safeParse(form).success) {
    return fail('invalidValue')
  }
  const parsed = parseProfessionalHoursForm(form)
  if (!parsed.ok) return fail('invalidValue', parsed.fieldErrors)
  const { error } = await ctx.client.rpc('save_professional_hours', {
    p_org: ctx.org.id,
    p_user: userId,
    p_periods: parsed.periods,
  })
  return finish(error, ctx.org.id)
}

/** Desliga o horário próprio: o profissional volta a seguir o horário da clínica. */
export async function clearProfessionalHours(
  renderedOrgId: string,
  userId: string,
): Promise<HoursFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId))
  if (ctx.fail) return ctx.fail
  if (!z.uuid().safeParse(userId).success) return fail('invalidValue')
  const { error } = await ctx.client.rpc('clear_professional_hours', {
    p_org: ctx.org.id,
    p_user: userId,
  })
  return finish(error, ctx.org.id)
}
