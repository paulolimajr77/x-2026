'use server'
// Ações de servidor das vendas. Cada ação: confere a clínica ativa (getOrgForWrite; o id da tela
// só é comparado, nunca gravado) e a permissão, valida com zod e grava com o contexto de
// auditoria assinado. O preço NÃO vem da tela: serviço, faixas e vigências são lidos do banco e
// o pedido é montado por buildSalePayload. O banco confere de novo (RLS, chaves compostas,
// gatilhos). Erro do banco vira chave de sales.errors.*; o que não é conhecido vira "generic" e
// vai para o registro de erros.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { isCivilDay } from '@/lib/finance/schema'
import { logError } from '@/lib/observability/log-error'
import { slotIssues, type AppointmentStatus, type SlotIssue } from '@/lib/agenda/slots'
import {
  effectiveHolidays,
  type BusinessHours,
  type ClinicHolidayRow,
  type EffectiveHoliday,
} from '@/lib/clinic/holidays'
import { createAuditedServerClient, createSupabaseServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { todayIn } from '@/lib/dates'
import { buildSalePayload, SalePayloadError, salePayloadToRpc } from './payload'

export type SaleState = {
  ok: boolean
  error: string | null
  fieldErrors: Record<string, string>
  saleId?: string
}

const refuse = (error: string, fieldErrors: Record<string, string> = {}): SaleState => ({
  ok: false,
  error,
  fieldErrors,
})

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const day = z.string().refine(isCivilDay)
const cents = z.number().int().min(0).max(100_000_000_000)

const SaleDraft = z.object({
  clientRequestId: uuid,
  patientId: uuid,
  serviceId: uuid,
  kind: z.enum(['package', 'plan']),
  // A pessoa escolheu "Agendar agora": sem atendimentos a venda não é gravada (não vende "sem marcar").
  scheduleNow: z.boolean().optional(),
  quantity: z.number().int().optional(),
  planMonths: z.number().int().optional(),
  startDate: day.optional(),
  validUntil: day.nullable().optional(),
  discountCents: cents.optional(),
  paymentMode: z.enum(['upfront', 'installments', 'per_session']),
  installmentCount: z.number().int().optional(),
  firstDue: day.optional(),
  installments: z
    .array(z.object({ amountCents: cents, dueDate: day }))
    .max(60)
    .optional(),
  paymentMethod: z.string().max(40).nullable().optional(),
  firstPaid: z.boolean().optional(),
  salesOwnerUserId: uuid.nullable().optional(),
  schedule: z
    .array(
      z.object({
        weekday: z.number().int().min(1).max(7),
        time: z.string().regex(/^\d{2}:\d{2}$/),
        professionalId: uuid,
        roomId: uuid.optional(),
      }),
    )
    .max(14)
    .optional(),
  appointments: z
    .array(
      z.object({
        startsAt: z.string().datetime(),
        professionalId: uuid,
        roomId: uuid.nullable().optional(),
      }),
    )
    .max(999)
    .optional(),
})

// O motivo do cancelamento: texto opcional, aparado, até o limite da coluna (200).
const CancelReason = z.string().trim().max(200).optional()

type DbError = { message: string; code?: string }

// Mensagem do banco -> chave de sales.errors.*
const DB_ERRORS: [needle: string, key: string][] = [
  ['installments_mismatch', 'installmentsMismatch'],
  ['sale_exhausted', 'saleExhausted'],
  ['sale_expired', 'saleExpired'],
  ['sale_out_of_period', 'saleOutOfPeriod'],
  ['sale_cancelled', 'saleCancelled'],
  ['sale_patient_mismatch', 'salePatientMismatch'],
  ['sale_service_mismatch', 'saleServiceMismatch'],
  ['sale_charge_mismatch', 'generic'],
  ['service_not_sold', 'serviceNotSold'],
  ['service_inactive', 'serviceInactive'],
  ['invalid_payment_method', 'invalidMethod'],
  ['invalid_sales_owner', 'invalidOwner'],
  ['invalid_professional', 'invalidProfessional'],
  ['room_full', 'roomFull'],
  ['sale_not_found', 'notFound'],
  ['sale_already_cancelled', 'saleCancelled'],
  ['patient_locked', 'patientLocked'],
  ['category_archived', 'categoryArchived'],
]

const PAYLOAD_ERRORS: Record<string, string> = {
  discount_exceeds_total: 'discountExceedsTotal',
  installments_mismatch: 'installmentsMismatch',
  invalid_quantity: 'invalidQuantity',
  service_not_sold: 'serviceNotSold',
  term_not_offered: 'termNotOffered',
  per_session_only_package: 'perSessionOnlyPackage',
  appointments_exceed_quantity: 'appointmentsExceedQuantity',
}

function dbFailure(error: DbError, orgId: string): SaleState {
  for (const [needle, key] of DB_ERRORS) if (error.message.includes(needle)) return refuse(key)
  if (error.code === '42501') return refuse('forbidden')
  if (error.code === '23503') return refuse('invalidReference')
  logError(new Error(`sales: ${error.code ?? ''} ${error.message}`), { route: 'sales', orgId })
  return refuse('generic')
}

async function context(
  renderedOrgId: string,
  permission: 'sales.create' | 'sales.cancel' | 'agenda.create',
) {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { refusal }
  const denied = { refusal: 'forbidden' as const }
  if (!(await checkPermission(permission)).allowed) return denied
  const client = await createAuditedServerClient()
  return client ? { refusal: null, org, client } : denied
}

/** Registra a venda de pacote ou de plano (e, se pedido, os atendimentos) numa transação só. */
export async function registerSale(renderedOrgId: string, draft: unknown): Promise<SaleState> {
  const ctx = await context(renderedOrgId, 'sales.create')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx

  const parsed = SaleDraft.safeParse(draft)
  if (!parsed.success) return refuse('invalidValue')
  const input = parsed.data
  if (input.scheduleNow && (input.appointments?.length ?? 0) === 0) return refuse('invalidValue')

  const [service, tiers, terms] = await Promise.all([
    client
      .from('services')
      .select(
        'id, single_price_cents, package_discount_enabled, sells_package, sells_plan, plan_sessions_per_week',
      )
      .eq('id', input.serviceId)
      .eq('organization_id', org.id)
      .maybeSingle(),
    client
      .from('service_package_tiers')
      .select('min_qty, unit_price_cents')
      .eq('service_id', input.serviceId)
      .eq('organization_id', org.id),
    client
      .from('service_plan_terms')
      .select('months, monthly_price_cents')
      .eq('service_id', input.serviceId)
      .eq('organization_id', org.id),
  ])
  for (const read of [service, tiers, terms]) if (read.error) return dbFailure(read.error, org.id)
  if (!service.data) return refuse('notFound')
  const svc = service.data

  let rpc: ReturnType<typeof salePayloadToRpc>
  try {
    rpc = salePayloadToRpc(
      buildSalePayload(
        {
          ...input,
          appointments: input.appointments?.map((a) => ({
            startsAt: new Date(a.startsAt),
            professionalId: a.professionalId,
            roomId: a.roomId ?? null,
          })),
        },
        {
          service: {
            id: svc.id,
            singlePriceCents: Number(svc.single_price_cents ?? 0),
            packageDiscountEnabled: svc.package_discount_enabled,
            sellsPackage: svc.sells_package,
            sellsPlan: svc.sells_plan,
            planSessionsPerWeek: svc.plan_sessions_per_week,
          },
          tiers: (tiers.data ?? []).map((t) => ({
            minQty: t.min_qty,
            unitCents: Number(t.unit_price_cents),
          })),
          terms: (terms.data ?? []).map((t) => ({
            months: t.months,
            monthlyPriceCents: Number(t.monthly_price_cents),
          })),
          tz: org.timezone,
          today: todayIn(org.timezone),
        },
      ),
    )
  } catch (error) {
    if (error instanceof SalePayloadError) return refuse(PAYLOAD_ERRORS[error.code] ?? 'generic')
    if (error instanceof RangeError) return refuse('invalidValue')
    throw error
  }

  const { data, error } = await client.rpc('register_sale', {
    p_org: org.id,
    p_sale: rpc.sale,
    p_installments: rpc.installments,
    p_appointments: rpc.appointments,
  })
  if (error) return dbFailure(error, org.id)

  revalidatePath('/vendas')
  revalidatePath('/agenda')
  revalidatePath('/financeiro/lancamentos')
  return { ok: true, error: null, fieldErrors: {}, saleId: String(data) }
}

/** Cancela a venda: apaga os lançamentos pendentes e mantém os pagos. */
export async function cancelSale(
  renderedOrgId: string,
  saleId: string,
  reason?: unknown,
): Promise<SaleState> {
  const ctx = await context(renderedOrgId, 'sales.cancel')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  if (!uuid.safeParse(saleId).success) return refuse('notFound')
  const parsedReason = CancelReason.safeParse(reason)
  if (!parsedReason.success) return refuse('invalidValue')

  const { error } = await client.rpc('cancel_sale', {
    p_org: org.id,
    p_sale_id: saleId,
    p_reason: parsedReason.data || null,
  })
  if (error) return dbFailure(error, org.id)

  revalidatePath('/vendas')
  revalidatePath('/financeiro/lancamentos')
  return { ok: true, error: null, fieldErrors: {} }
}

export type SlotCheckState = {
  ok: boolean
  error: string | null
  /** Os avisos de cada horário pedido, na mesma ordem. Avisos não impedem a venda. */
  issues: SlotIssue[][]
}

const SlotCheckInput = z.object({
  serviceId: uuid,
  slots: z.array(z.object({ startsAt: z.string().datetime(), professionalId: uuid })).max(999),
})

/**
 * Avisos dos horários de "Agendar agora" (clínica fechada, feriado, fora do expediente,
 * profissional ocupado). Só lê; quem não pode agendar não recebe nada. A lotação da sala e as
 * travas da venda ficam com o banco na hora de registrar.
 */
export async function checkSaleSlots(
  renderedOrgId: string,
  input: unknown,
): Promise<SlotCheckState> {
  const none = (error: string): SlotCheckState => ({ ok: false, error, issues: [] })
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return none(refusal)
  if (!(await checkPermission('agenda.create')).allowed) return none('forbidden')
  const parsed = SlotCheckInput.safeParse(input)
  if (!parsed.success) return none('invalidValue')
  const { serviceId, slots } = parsed.data
  if (slots.length === 0) return { ok: true, error: null, issues: [] }

  const client = await createSupabaseServerClient()
  if (!client) return none('forbidden')
  const times = slots.map((slot) => new Date(slot.startsAt).getTime())
  const from = new Date(Math.min(...times) - 24 * 3_600_000)
  const to = new Date(Math.max(...times) + 24 * 3_600_000)
  const [service, hours, holidays, existing] = await Promise.all([
    client
      .from('services')
      .select('duration_min, is_group_class')
      .eq('id', serviceId)
      .eq('organization_id', org.id)
      .maybeSingle(),
    client
      .from('business_hours')
      .select('weekday, is_open, opens_at, closes_at')
      .eq('organization_id', org.id),
    client
      .from('clinic_holidays')
      .select('kind, holiday_key, name, month, day')
      .eq('organization_id', org.id),
    client
      .from('appointments')
      .select('starts_at, ends_at, professional_user_id, service_id, status')
      .eq('organization_id', org.id)
      .in('professional_user_id', [...new Set(slots.map((s) => s.professionalId))])
      .gte('starts_at', from.toISOString())
      .lt('starts_at', to.toISOString())
      .limit(1000),
  ])
  const failure = service.error ?? hours.error ?? holidays.error ?? existing.error
  if (failure) {
    logError(new Error(`sales: ${failure.code ?? ''} ${failure.message}`), {
      route: 'sales',
      orgId: org.id,
    })
    return none('generic')
  }
  const svc = service.data
  if (!svc) return none('notFound')

  const years = new Set(times.map((t) => new Date(t).getUTCFullYear()))
  for (const year of [...years]) years.add(year - 1).add(year + 1)
  const effective: EffectiveHoliday[] = [...years].flatMap((year) =>
    effectiveHolidays(org.country, year, (holidays.data ?? []) as ClinicHolidayRow[]),
  )
  const context = {
    tz: org.timezone,
    hours: (hours.data ?? []) as BusinessHours[],
    holidays: effective,
    existing: (existing.data ?? []).map((a) => ({
      startsAt: new Date(a.starts_at),
      endsAt: new Date(a.ends_at),
      professionalId: a.professional_user_id,
      serviceId: a.service_id,
      status: a.status as AppointmentStatus,
    })),
    blocks: [],
    groupServiceIds: new Set(svc.is_group_class ? [serviceId] : []),
  }
  return {
    ok: true,
    error: null,
    issues: slots.map((slot) =>
      slotIssues(
        {
          startsAt: new Date(slot.startsAt),
          durationMin: svc.duration_min,
          professionalId: slot.professionalId,
          serviceId,
        },
        context,
      ),
    ),
  }
}
