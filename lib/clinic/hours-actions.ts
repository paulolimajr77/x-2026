'use server'
// Ações de servidor de Horários e feriados (tarefa 1.3). Cada ação: clínica ativa
// (getActiveOrg, nunca do formulário) -> permissão -> zod/regras -> gravação com o contexto de
// auditoria assinado. O banco confere de novo (RLS: hours_edit, holidays_create/delete).
import { revalidatePath } from 'next/cache'
import { checkPermission, getActiveOrg } from '@/lib/auth/guards'
import { getCountryConfig } from '@/lib/country'
import { logError } from '@/lib/observability/log-error'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { createAuditedServerClient } from '@/lib/supabase/server'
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
  if (error.code === '23514') return fail('invalidValue')
  logError(error, { route: '/configuracoes/horarios', orgId })
  return fail('generic')
}

async function context(permission: PermissionKey) {
  const org = await getActiveOrg()
  if (!org) return null
  if (!(await checkPermission(permission)).allowed) return null
  const client = await createAuditedServerClient()
  return client ? { org, client } : null
}

/** Salva os 7 dias de uma vez. */
export async function saveBusinessHours(
  _: HoursFormState,
  form: FormData,
): Promise<HoursFormState> {
  const ctx = await context('clinic_settings.hours_edit')
  if (!ctx) return fail('forbidden')
  const parsed = parseHoursForm(form)
  if (!parsed.ok) return fail('invalidValue', parsed.fieldErrors)

  for (const day of parsed.days) {
    const { data, error } = await ctx.client
      .from('business_hours')
      .update({ is_open: day.is_open, opens_at: day.opens_at, closes_at: day.closes_at })
      .eq('organization_id', ctx.org.id)
      .eq('weekday', day.weekday)
      .select('weekday')
    if (error) return mapError(error, ctx.org.id)
    if (!data || data.length !== 1) return fail('forbidden')
  }
  revalidatePath('/configuracoes/horarios')
  return done
}

/** Marca os horários como conferidos (some a barra "Confirmar horários"). */
export async function confirmBusinessHours(): Promise<HoursFormState> {
  const ctx = await context('clinic_settings.hours_edit')
  if (!ctx) return fail('forbidden')
  const { error } = await ctx.client.rpc('confirm_business_hours', { p_org: ctx.org.id })
  if (error) return mapError(error, ctx.org.id)
  revalidatePath('/configuracoes/horarios')
  return done
}

/** "Novo feriado": feriado próprio da clínica. */
export async function addCustomHoliday(_: HoursFormState, form: FormData): Promise<HoursFormState> {
  const ctx = await context('clinic_settings.holidays_create')
  if (!ctx) return fail('forbidden')
  const parsed = validateHoliday({
    name: String(form.get('name') ?? ''),
    month: String(form.get('month') ?? ''),
    day: String(form.get('day') ?? ''),
  })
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
export async function deleteCustomHoliday(id: string): Promise<HoursFormState> {
  const ctx = await context('clinic_settings.holidays_delete')
  if (!ctx) return fail('forbidden')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail('invalidValue')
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
export async function setNationalHolidayOff(key: string, off: boolean): Promise<HoursFormState> {
  const ctx = await context(
    off ? 'clinic_settings.holidays_delete' : 'clinic_settings.holidays_create',
  )
  if (!ctx) return fail('forbidden')
  if (!KEY_IN_CALENDAR(ctx.org.country, key, 'national')) return fail('invalidValue')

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
export async function setSuggestedHolidayOn(key: string, on: boolean): Promise<HoursFormState> {
  const ctx = await context(
    on ? 'clinic_settings.holidays_create' : 'clinic_settings.holidays_delete',
  )
  if (!ctx) return fail('forbidden')
  if (!KEY_IN_CALENDAR(ctx.org.country, key, 'suggested')) return fail('invalidValue')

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
