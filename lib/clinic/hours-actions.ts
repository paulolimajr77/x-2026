'use server'
// Ações de servidor de Horários e feriados (tarefa 1.3). Cada ação: clínica ativa
// (getOrgForWrite: a ativa, e a tela tem de ser dela) -> permissão -> zod/regras -> gravação com
// o contexto de auditoria assinado. O banco confere de novo (RLS: hours_edit, holidays_create/delete).
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { getCountryConfig } from '@/lib/country'
import { HOLD_MAX_MINUTES, HOLD_MIN_MINUTES } from '@/lib/agenda/booking-payment'
import { logError } from '@/lib/observability/log-error'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import { parseHoursForm, validateHoliday, type HoursFormState } from './hours'

const fail = (error: string, fieldErrors: Record<string, string> = {}): HoursFormState => ({
  ok: false,
  error,
  fieldErrors,
})
const done: HoursFormState = { ok: true, error: null, fieldErrors: {} }

type PgError = { code?: string; message: string }

/** Erro do banco -> chave de tela. Desconhecido vira 'generic' e vai para o registro de erros. */
function mapError(error: PgError, orgId: string): HoursFormState {
  if (error.code === '23505') return fail('duplicate')
  if (error.code === '42501') return fail('forbidden')
  if (error.code === '23514' || error.code === '22023') return fail('invalidValue')
  logError(error, { route: '/configuracoes/horarios', orgId })
  return fail('generic')
}

async function context({ org, refusal }: OrgForWrite, permission: PermissionKey) {
  if (!org) return { refusal }
  const denied = { refusal: 'forbidden' as const }
  if (!(await checkPermission(permission)).allowed) return denied
  const client = await createAuditedServerClient()
  return client ? { refusal: null, org, client } : denied
}

/** Salva os 7 dias de uma vez. */
export async function saveBusinessHours(
  renderedOrgId: string,
  _: HoursFormState,
  form: FormData,
): Promise<HoursFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'clinic_settings.hours_edit')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  // Os campos o parseHoursForm valida; aqui, que o envio é mesmo um formulário.
  if (!z.instanceof(FormData).safeParse(form).success) return fail('invalidValue')
  const parsed = parseHoursForm(form)
  if (!parsed.ok) return fail('invalidValue', parsed.fieldErrors)

  // Os 7 dias numa chamada só: ou grava todos, ou nenhum.
  const { error } = await ctx.client.rpc('save_business_hours', {
    p_org: ctx.org.id,
    p_days: parsed.days,
  })
  if (error) return mapError(error, ctx.org.id)
  revalidatePath('/configuracoes/horarios')
  return done
}

/** Marca os horários como conferidos (some a barra "Confirmar horários"). */
export async function confirmBusinessHours(renderedOrgId: string): Promise<HoursFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'clinic_settings.hours_edit')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  const { error } = await ctx.client.rpc('confirm_business_hours', { p_org: ctx.org.id })
  if (error) return mapError(error, ctx.org.id)
  revalidatePath('/configuracoes/horarios')
  return done
}

const cancelDeadline = z.number().int().min(0).max(168)

/** Prazo em horas para desmarcar sem perder a sessão (1.34); 0 desliga. */
export async function setCancelDeadline(
  renderedOrgId: string,
  hours: number,
): Promise<HoursFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'clinic_settings.hours_edit')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  const parsed = cancelDeadline.safeParse(hours)
  if (!parsed.success) return fail('invalidValue')
  const { error } = await ctx.client.rpc('set_cancel_deadline', {
    p_org: ctx.org.id,
    p_hours: parsed.data,
  })
  if (error) return mapError(error, ctx.org.id)
  revalidatePath('/configuracoes/horarios')
  return done
}

const bookingPayment = z
  .object({
    mode: z.enum(['off', 'deposit', 'full']),
    percent: z.number().int().min(1).max(100).nullable(),
    holdMinutes: z.number().int().min(HOLD_MIN_MINUTES).max(HOLD_MAX_MINUTES),
    forfeit: z.enum(['deposit', 'full']),
  })
  .refine((value) => value.mode !== 'deposit' || value.percent !== null)

/**
 * Regra "Pagamento antes de marcar" (1.35): Desligado, Sinal (% do valor) ou Pagamento cheio, a
 * espera pelo pagamento e o que se perde ao desmarcar fora do prazo. A porcentagem só vale no Sinal.
 */
export async function setBookingPayment(
  renderedOrgId: string,
  input: {
    mode: 'off' | 'deposit' | 'full'
    percent: number | null
    holdMinutes: number
    forfeit: 'deposit' | 'full'
  },
): Promise<HoursFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'clinic_settings.hours_edit')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  const parsed = bookingPayment.safeParse(input)
  if (!parsed.success) return fail('invalidValue')
  const { error } = await ctx.client.rpc('set_booking_payment', {
    p_org: ctx.org.id,
    p_mode: parsed.data.mode,
    p_percent: parsed.data.mode === 'deposit' ? parsed.data.percent : null,
    p_hold_minutes: parsed.data.holdMinutes,
    p_forfeit: parsed.data.forfeit,
  })
  if (error) return mapError(error, ctx.org.id)
  revalidatePath('/configuracoes/horarios')
  revalidatePath('/agenda')
  return done
}

/** "Novo feriado": feriado próprio da clínica. */
export async function addCustomHoliday(
  renderedOrgId: string,
  _: HoursFormState,
  form: FormData,
): Promise<HoursFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'clinic_settings.holidays_create')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  // Campo ausente vira vazio (recusado em validateHoliday).
  const field = z.string().catch('')
  const parsed = validateHoliday(
    z
      .object({ name: field, month: field, day: field })
      .parse({ name: form.get('name'), month: form.get('month'), day: form.get('day') }),
  )
  if (!parsed.ok) return fail('invalidValue', parsed.fieldErrors)

  const { error } = await ctx.client.from('clinic_holidays').insert({
    organization_id: ctx.org.id,
    kind: 'custom',
    ...parsed.value,
  })
  if (error) return mapError(error, ctx.org.id)
  revalidatePath('/configuracoes/horarios')
  return done
}

/** Apaga um feriado próprio (por id; a clínica vem da sessão). */
export async function deleteCustomHoliday(
  renderedOrgId: string,
  id: string,
): Promise<HoursFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'clinic_settings.holidays_delete')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!z.uuid().safeParse(id).success) return fail('invalidValue')
  const { data, error } = await ctx.client
    .from('clinic_holidays')
    .delete()
    .eq('organization_id', ctx.org.id)
    .eq('id', id)
    .eq('kind', 'custom')
    .select('id')
  if (error) return mapError(error, ctx.org.id)
  if (!data || data.length !== 1) return fail('forbidden')
  revalidatePath('/configuracoes/horarios')
  return done
}

// A chave tem de estar no calendário do país (KEY_IN_CALENDAR, depois da permissão).
const holidaySwitch = z.object({ key: z.string(), on: z.boolean() })

const KEY_IN_CALENDAR = (country: 'BR' | 'PT', key: string, list: 'national' | 'suggested') => {
  const config = getCountryConfig(country)
  const year = 2027 // as chaves não mudam de ano para ano
  const holidays =
    list === 'national' ? config.nationalHolidays(year) : config.suggestedHolidays(year)
  return holidays.some((h) => h.key === key)
}

/**
 * Tira (off = true) ou devolve (off = false) um feriado nacional.
 * Tirar exige holidays_delete; devolver exige holidays_create.
 */
export async function setNationalHolidayOff(
  renderedOrgId: string,
  key: string,
  off: boolean,
): Promise<HoursFormState> {
  const input = holidaySwitch.safeParse({ key, on: off })
  const ctx = await context(
    await getOrgForWrite(renderedOrgId),
    off ? 'clinic_settings.holidays_delete' : 'clinic_settings.holidays_create',
  )
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!input.success || !KEY_IN_CALENDAR(ctx.org.country, key, 'national')) {
    return fail('invalidValue')
  }

  if (off) {
    const { error } = await ctx.client
      .from('clinic_holidays')
      .insert({ organization_id: ctx.org.id, kind: 'national_off', holiday_key: key })
    if (error && error.code !== '23505') return mapError(error, ctx.org.id)
  } else {
    const { error } = await ctx.client
      .from('clinic_holidays')
      .delete()
      .eq('organization_id', ctx.org.id)
      .eq('kind', 'national_off')
      .eq('holiday_key', key)
    if (error) return mapError(error, ctx.org.id)
  }
  revalidatePath('/configuracoes/horarios')
  return done
}

/**
 * Liga (on = true) ou desliga (on = false) um feriado sugerido.
 * Ligar exige holidays_create; desligar exige holidays_delete.
 */
export async function setSuggestedHolidayOn(
  renderedOrgId: string,
  key: string,
  on: boolean,
): Promise<HoursFormState> {
  const input = holidaySwitch.safeParse({ key, on })
  const ctx = await context(
    await getOrgForWrite(renderedOrgId),
    on ? 'clinic_settings.holidays_create' : 'clinic_settings.holidays_delete',
  )
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!input.success || !KEY_IN_CALENDAR(ctx.org.country, key, 'suggested')) {
    return fail('invalidValue')
  }

  if (on) {
    const { error } = await ctx.client
      .from('clinic_holidays')
      .insert({ organization_id: ctx.org.id, kind: 'suggested_on', holiday_key: key })
    if (error && error.code !== '23505') return mapError(error, ctx.org.id)
  } else {
    const { error } = await ctx.client
      .from('clinic_holidays')
      .delete()
      .eq('organization_id', ctx.org.id)
      .eq('kind', 'suggested_on')
      .eq('holiday_key', key)
    if (error) return mapError(error, ctx.org.id)
  }
  revalidatePath('/configuracoes/horarios')
  return done
}
