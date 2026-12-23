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
import { loadSlotContext } from '@/lib/agenda/slot-context'
import { slotIssues, type SlotIssue } from '@/lib/agenda/slots'
import { createAuditedServerClient, createSupabaseServerClient } from '@/lib/supabase/server'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import { todayIn } from '@/lib/dates'
import { renewalStart, type PlanRenewal } from './renew'
import { buildSalePayload, SALE_ERROR_KEYS, SalePayloadError, salePayloadToRpc } from './payload'
import { loadSaleOptions, toPack, type SaleOptions } from './read'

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

const uuid = z.uuid()
const day = z.string().refine(isCivilDay)
const cents = z.number().int().min(0).max(100_000_000_000)

const SaleDraft = z.object({
  clientRequestId: uuid,
  patientId: uuid,
  serviceId: uuid,
  // "Vender um pacote novo": o atendimento já marcado que vira a 1ª sessão (painel dele).
  linkAppointmentId: uuid.optional(),
  // O instante em que a tela viu o atendimento: sem ele não se vende por cima de outra mudança.
  linkSeenUpdatedAt: z.string().max(40).optional(),
  kind: z.enum(['package', 'plan']),
  // A pessoa escolheu "Agendar agora": sem atendimentos a venda não é gravada (não vende "sem marcar").
  scheduleNow: z.boolean().optional(),
  quantity: z.number().int().optional(),
  // Pack pronto escolhido (1.10c): o servidor confere com o que o banco tem.
  packId: uuid.nullable().optional(),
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
  ['forbidden_first_paid', 'forbidden'],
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
  ['outside_professional_hours', 'outsideProfessionalHours'],
  ['slot_blocked', 'slotBlocked'],
  ['outside_clinic_hours', 'outsideClinicHours'],
  ['clinic_closed_day', 'clinicClosedDay'],
  ['room_full', 'roomFull'],
  ['group_requires_room', 'groupRequiresRoom'],
  ['sale_not_found', 'notFound'],
  ['sale_already_cancelled', 'saleCancelled'],
  ['patient_locked', 'patientLocked'],
  ['patient_archived', 'patientArchived'],
  ['category_archived', 'categoryArchived'],
  ['charge_already_paid', 'chargeAlreadyPaid'],
  ['appointment_cancelled', 'appointmentCancelled'],
  ['appointment_changed', 'appointmentChanged'],
  ['appointment_not_found', 'appointmentNotFound'],
  ['pack_mismatch', 'packMismatch'],
  ['pack_required', 'packRequired'],
  ['pack_price_mismatch', 'packPriceMismatch'],
  ['professional_not_in_service', 'professionalNotInService'],
  ['not_a_professional', 'invalidProfessional'],
]

function dbFailure(error: DbError, orgId: string): SaleState {
  for (const [needle, key] of DB_ERRORS) if (error.message.includes(needle)) return refuse(key)
  if (error.code === '42501') return refuse('forbidden')
  if (error.code === '23503') return refuse('invalidReference')
  logError(new Error(`sales: ${error.code ?? ''} ${error.message}`), { route: 'sales', orgId })
  return refuse('generic')
}

async function context(
  { org, refusal }: OrgForWrite,
  permission: 'sales.create' | 'sales.cancel' | 'agenda.create',
) {
  if (!org) return { refusal }
  const denied = { refusal: 'forbidden' as const }
  if (!(await checkPermission(permission)).allowed) return denied
  const client = await createAuditedServerClient()
  return client ? { refusal: null, org, client } : denied
}

/** Registra a venda de pacote ou de plano (e, se pedido, os atendimentos) numa transação só. */
export async function registerSale(renderedOrgId: string, draft: unknown): Promise<SaleState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'sales.create')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx

  const parsed = SaleDraft.safeParse(draft)
  if (!parsed.success) return refuse('invalidValue')
  const input = parsed.data
  // 1ª parcela já paga só com a permissão própria (1.32-J1; o banco confere de novo).
  if (input.firstPaid && !(await checkPermission('sales.first_paid')).allowed) {
    return refuse('forbidden')
  }
  if (input.scheduleNow && (input.appointments?.length ?? 0) === 0) return refuse('invalidValue')
  const seenAt = input.linkSeenUpdatedAt
  if (input.linkAppointmentId && !seenAt) return refuse('invalidValue')

  // Os preços não saem das tabelas de serviço (1.43): vêm de service_price_list (quem vende sempre
  // tem sales.finance_view).
  const [service, packs, priced] = await Promise.all([
    client
      .from('services')
      .select('id, package_discount_enabled, sells_package, sells_plan, plan_sessions_per_week')
      .eq('id', input.serviceId)
      .eq('organization_id', org.id)
      .maybeSingle(),
    client
      .from('service_packs')
      .select('id, sessions, active, sort')
      .eq('service_id', input.serviceId)
      .eq('organization_id', org.id),
    client.rpc('service_price_list', { p_org: org.id }),
  ])
  for (const read of [service, packs, priced]) if (read.error) return dbFailure(read.error, org.id)
  const prices = (priced.data ?? []).filter((x) => x.service_id === input.serviceId)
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
            singlePriceCents: Number(prices.find((x) => x.kind === 'single')?.cents ?? 0),
            packageDiscountEnabled: svc.package_discount_enabled,
            sellsPackage: svc.sells_package,
            sellsPlan: svc.sells_plan,
            planSessionsPerWeek: svc.plan_sessions_per_week,
          },
          tiers: prices
            .filter((x) => x.kind === 'tier')
            .map((x) => ({ minQty: x.min_qty ?? 0, unitCents: Number(x.cents) })),
          terms: prices
            .filter((x) => x.kind === 'plan')
            .map((x) => ({ months: x.months ?? 0, monthlyPriceCents: Number(x.cents) })),
          packs: (packs.data ?? []).map((p) =>
            toPack({
              ...p,
              total_cents: Number(
                prices.find((x) => x.kind === 'pack' && x.pack_id === p.id)?.cents ?? 0,
              ),
            }),
          ),
          tz: org.timezone,
          today: todayIn(org.timezone),
        },
      ),
    )
  } catch (error) {
    if (error instanceof SalePayloadError) return refuse(SALE_ERROR_KEYS[error.code] ?? 'generic')
    if (error instanceof RangeError) return refuse('invalidValue')
    throw error
  }

  const { data, error } = await client.rpc('register_sale', {
    p_org: org.id,
    p_sale: rpc.sale,
    p_installments: rpc.installments,
    p_appointments: rpc.appointments,
    ...(input.linkAppointmentId
      ? { p_link_appointment_id: input.linkAppointmentId, p_link_seen_updated_at: seenAt }
      : {}),
  })
  if (error) return dbFailure(error, org.id)

  revalidatePath('/vendas')
  revalidatePath('/agenda')
  revalidatePath('/pacientes')
  revalidatePath('/financeiro/lancamentos')
  return { ok: true, error: null, fieldErrors: {}, saleId: String(data) }
}

/** Cancela a venda: apaga os lançamentos pendentes e mantém os pagos. */
export async function cancelSale(
  renderedOrgId: string,
  saleId: string,
  reason?: unknown,
): Promise<SaleState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'sales.cancel')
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
  revalidatePath('/vendas/acabando')
  revalidatePath('/financeiro/lancamentos')
  // Os atendimentos futuros da venda saem da agenda junto.
  revalidatePath('/agenda')
  return { ok: true, error: null, fieldErrors: {} }
}

/** Quantos atendimentos marcados o cancelamento da venda vai desmarcar (a janela avisa antes). */
export async function getSaleFutureAppointmentsCount(
  renderedOrgId: string,
  saleId: string,
): Promise<{ ok: boolean; error: string | null; count: number }> {
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'sales.cancel')
  if (ctx.refusal !== null) return { ok: false, error: ctx.refusal, count: 0 }
  if (!uuid.safeParse(saleId).success) return { ok: false, error: 'notFound', count: 0 }
  const { data, error } = await ctx.client.rpc('sale_future_appointments_count', {
    p_org: ctx.org.id,
    p_sale_id: saleId,
  })
  if (error) return { ok: false, error: dbFailure(error, ctx.org.id).error, count: 0 }
  return { ok: true, error: null, count: typeof data === 'number' ? data : 0 }
}

/**
 * O que o painel "Nova venda" precisa, pedido só quando alguém o abre a partir da agenda.
 * `schedule`: o Agendar (ainda sem atendimento) deixa a venda marcar as sessões ("Agendar agora",
 * só com agenda.create); o painel de um atendimento que já existe não marca nada.
 */
export async function getSaleOptionsForAppointment(
  renderedOrgId: string,
  input?: unknown,
): Promise<{ ok: boolean; error: string | null; options: SaleOptions | null }> {
  const none = (error: string) => ({ ok: false, error, options: null })
  const parsed = z.object({ schedule: z.boolean().optional() }).safeParse(input ?? {})
  if (!parsed.success) return none('invalidValue')
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return none(refusal)
  if (!(await checkPermission('sales.create')).allowed) return none('forbidden')
  const client = await createSupabaseServerClient()
  if (!client) return none('forbidden')
  try {
    const options = await loadSaleOptions(client, org, {
      schedule: parsed.data.schedule === true && (await checkPermission('agenda.create')).allowed,
      createPatient: false,
      manageLists: false,
    })
    return { ok: true, error: null, options }
  } catch (error) {
    logError(error, { route: 'getSaleOptionsForAppointment', orgId: org.id })
    return none('generic')
  }
}

/** "Renovar plano": as opções da Nova venda e a renovação (serviço, vigência e início) do plano. */
export async function getPlanRenewal(
  renderedOrgId: string,
  saleId: string,
): Promise<{
  ok: boolean
  error: string | null
  options: SaleOptions | null
  serviceId: string | null
  renewal: PlanRenewal | null
}> {
  const none = (error: string) => ({
    ok: false,
    error,
    options: null,
    serviceId: null,
    renewal: null,
  })
  const ctx = await context(await getOrgForWrite(renderedOrgId), 'sales.create')
  if (ctx.refusal !== null) return none(ctx.refusal)
  if (!uuid.safeParse(saleId).success) return none('notFound')
  const { data, error } = await ctx.client
    .from('sales')
    .select('service_id, plan_months, period_end, kind, cancelled_at')
    .eq('id', saleId)
    .eq('organization_id', ctx.org.id)
    .maybeSingle()
  if (error) return none(dbFailure(error, ctx.org.id).error ?? 'generic')
  if (!data || data.kind !== 'plan' || data.cancelled_at !== null) return none('notFound')
  try {
    const options = await loadSaleOptions(ctx.client, ctx.org, {
      schedule: (await checkPermission('agenda.create')).allowed,
      createPatient: false,
      manageLists: false,
    })
    return {
      ok: true,
      error: null,
      options,
      serviceId: data.service_id,
      renewal: {
        months: data.plan_months,
        startDate: renewalStart(data.period_end, options.today),
      },
    }
  } catch (failure) {
    logError(failure, { route: 'getPlanRenewal', orgId: ctx.org.id })
    return none('generic')
  }
}

export type SlotCheckState = {
  ok: boolean
  error: string | null
  /** Os avisos de cada horário pedido, na mesma ordem. Os de `refuses` impedem a venda (1.48). */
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
  const loaded = await loadSlotContext(client, org, {
    serviceId,
    professionalIds: slots.map((s) => s.professionalId),
    starts: slots.map((s) => new Date(s.startsAt)),
  })
  if (!loaded.ok) {
    if (!loaded.error) return none('notFound')
    logError(new Error(`sales: ${loaded.error.code ?? ''} ${loaded.error.message}`), {
      route: 'sales',
      orgId: org.id,
    })
    return none('generic')
  }

  return {
    ok: true,
    error: null,
    issues: slots.map((slot) =>
      slotIssues(
        {
          startsAt: new Date(slot.startsAt),
          durationMin: loaded.durationMin,
          professionalId: slot.professionalId,
          serviceId,
        },
        loaded.context,
      ),
    ),
  }
}
