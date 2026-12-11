'use server'
// Ações de servidor da lista de vendas. Cada uma confere a clínica ativa (getOrgForWrite; o id da
// tela só é comparado, nunca gravado), a permissão e a forma dos dados. O banco confere de novo
// (RLS e os gatilhos de public.sales): mudar o responsável e a validade é o único update que
// app.sales_before_update aceita, e o responsável tem de ser membro ativo da clínica.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { appointmentOccupiesSale } from '@/lib/agenda/late-cancel'
import { authorshipOf, type Authorship } from '@/lib/authorship'
import { checkPermission } from '@/lib/auth/guards'
import { isCivilDay } from '@/lib/finance/schema'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient, createSupabaseServerClient } from '@/lib/supabase/server'
import { unnamedMemberLabel, withMemberNames } from '@/lib/team/member-name'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import type { PaymentMode } from './payload'

export type SaleUpdateState = { ok: boolean; error: string | null }

const uuid = z.uuid()
const day = z.string().refine(isCivilDay)

const SaleEdit = z.object({
  ownerId: uuid.nullable(),
  validUntil: day.nullable(),
})

type DbError = { message: string; code?: string }

// Mensagem do banco -> chave de sales.errors.*
const DB_ERRORS: [needle: string, key: string][] = [
  ['invalid_sales_owner', 'invalidOwner'],
  ['sale_cancelled', 'saleCancelled'],
  ['sale_not_found', 'notFound'],
  ['sale_amount_locked', 'generic'],
  ['sale_date_locked', 'generic'],
  ['reason_required', 'reasonRequired'],
  ['total_below_received', 'totalBelowReceived'],
  ['pending_too_small', 'pendingTooSmall'],
  ['sale_changed', 'saleChanged'],
  ['professional_not_in_service', 'professionalNotInService'],
  ['not_a_professional', 'invalidProfessional'],
  ['invalid_total', 'invalidTotal'],
  ['status_via_record', 'forbidden'],
  ['quantity_below_used', 'quantityBelowUsed'],
  ['plan_quantity_locked', 'planQuantityLocked'],
  ['nothing_to_change', 'nothingToChange'],
  ['invalid_quantity', 'invalidValue'],
]

function dbFailure(error: DbError, orgId: string): SaleUpdateState {
  for (const [needle, key] of DB_ERRORS) if (error.message.includes(needle)) return fail(key)
  if (error.code === '42501') return fail('forbidden')
  if (error.code === '23503') return fail('invalidReference')
  logError(new Error(`sales list: ${error.code ?? ''} ${error.message}`), {
    route: 'sales',
    orgId,
  })
  return fail('generic')
}

const fail = (error: string): SaleUpdateState => ({ ok: false, error })

/** Muda o responsável e, no pacote, a validade. O resto da venda está travado no banco. */
export async function updateSaleDetails(
  renderedOrgId: string,
  saleId: string,
  input: unknown,
): Promise<SaleUpdateState> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
  if (!(await checkPermission('sales.edit')).allowed) return fail('forbidden')
  if (!uuid.safeParse(saleId).success) return fail('invalidValue')
  const parsed = SaleEdit.safeParse(input)
  if (!parsed.success) return fail('invalidValue')
  const { ownerId, validUntil } = parsed.data

  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')

  const sale = await client
    .from('sales')
    .select('id, kind, sold_on, cancelled_at')
    .eq('id', saleId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (sale.error) return dbFailure(sale.error, org.id)
  if (!sale.data) return fail('notFound')
  if (sale.data.cancelled_at) return fail('saleCancelled')
  // A validade só existe no pacote (o plano tem o período, que não muda).
  const nextValidUntil = sale.data.kind === 'package' ? validUntil : null
  if (sale.data.kind !== 'package' && validUntil !== null) return fail('invalidValue')
  if (nextValidUntil !== null && nextValidUntil < sale.data.sold_on) return fail('invalidValue')

  const { error } = await client
    .from('sales')
    .update({ sales_owner_user_id: ownerId, valid_until: nextValidUntil })
    .eq('id', saleId)
    .eq('organization_id', org.id)
  if (error) return dbFailure(error, org.id)

  revalidatePath('/vendas')
  revalidatePath('/vendas/acabando')
  return { ok: true, error: null }
}

const AdjustSale = z.object({
  // Nulo = mantém (quem não vê os valores só muda as sessões).
  totalCents: z.number().int().positive().max(1_000_000_000).nullable(),
  quantity: z.number().int().positive().max(1000).nullable(),
  reason: z.string().trim().min(5).max(200),
  expectedUpdatedAt: z.string().min(1).max(40),
})

/**
 * Muda o total e/ou as sessões da venda pelo painel (1.29), com justificativa. O banco
 * (public.adjust_sale) confere a permissão, a versão vista, o recebido, as sessões usadas e grava
 * o ajuste com o autor; o que já foi recebido não muda.
 */
export async function adjustSale(
  renderedOrgId: string,
  saleId: string,
  input: unknown,
): Promise<SaleUpdateState> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
  if (!(await checkPermission('sales.edit')).allowed) return fail('forbidden')
  if (!uuid.safeParse(saleId).success) return fail('invalidValue')
  const parsed = AdjustSale.safeParse(input)
  if (!parsed.success) {
    const reason = parsed.error.issues.some((i) => i.path[0] === 'reason')
    return fail(reason ? 'reasonRequired' : 'invalidValue')
  }
  const { totalCents, quantity, reason, expectedUpdatedAt } = parsed.data
  if (totalCents === null && quantity === null) return fail('nothingToChange')
  if (totalCents !== null && !(await checkPermission('sales.finance_view')).allowed) {
    return fail('forbidden')
  }

  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { error } = await client.rpc('adjust_sale', {
    p_org: org.id,
    p_sale_id: saleId,
    p_total_cents: totalCents,
    p_quantity: quantity,
    p_reason: reason,
    p_expected_updated_at: expectedUpdatedAt,
  })
  if (error) return dbFailure(error, org.id)

  revalidatePath('/vendas')
  revalidatePath('/vendas/acabando')
  revalidatePath('/pacientes')
  revalidatePath('/financeiro/lancamentos')
  return { ok: true, error: null }
}

export type SalePanelAppointment = {
  id: string
  /** Instante do atendimento, ISO. */
  startsAt: string
  status: 'scheduled' | 'pending_payment' | 'done' | 'cancelled' | 'no_show'
  /** Desmarcado fora do prazo: a sessão conta como usada (1.34). */
  lateCancel: boolean
  serviceName: string
}

export type SalePanelData = {
  id: string
  kind: 'package' | 'plan'
  soldOn: string
  validUntil: string | null
  periodEnd: string | null
  ownerUserId: string | null
  /** Quem registrou a venda e quando (1.46); nulo sem autor conhecido. */
  createdBy: Authorship | null
  cancelled: boolean
  /** Atendimentos que a pessoa pode ver (a RLS da agenda decide). */
  appointments: SalePanelAppointment[]
  /** A equipe ativa (mais o responsável de agora), só para quem edita; senão vazia. */
  members: { id: string; name: string }[]
  /** As parcelas; valor e vencimento nulos sem `sales.finance_view`. */
  installments: SalePanelInstallment[]
  /** Versão da venda (o ajuste confere). */
  updatedAt: string
  /** Ajustes da venda (preço, sessões e as trocas de profissional antigas), do mais antigo ao mais novo. */
  adjustments: SaleAdjustment[]
  /** Sessões da venda e quantas já foram usadas ou estão agendadas (o mínimo do ajuste). */
  quantity: number
  usedOrScheduled: number
  /** Valores do Resumo; nulos sem `sales.finance_view`. */
  fullPriceCents: number | null
  discountCents: number | null
  totalCents: number | null
  paymentMode: PaymentMode
  paymentMethodName: string | null
  /** Pode ajustar sessões (sales.edit) e o total (sales.edit + sales.finance_view). */
  canAdjust: boolean
  canAdjustTotal: boolean
  /** Receber a próxima parcela (finance.edit). */
  canReceive: boolean
  /** Serviço da venda ("Agendar" já vem com ele). */
  serviceId: string
}

export type SaleAdjustment = {
  id: string
  at: string
  kind: 'professional' | 'price' | 'quantity' | 'unit_price'
  actorName: string | null
  fromProfessional: string | null
  toProfessional: string | null
  fromTotalCents: number | null
  toTotalCents: number | null
  fromQuantity: number | null
  toQuantity: number | null
  reason: string
}

export type SalePanelInstallment = {
  /** Id do lançamento (tocar abre o lançamento; "Registrar" recebe a próxima). */
  entryId: string
  n: number
  count: number
  state: 'paid' | 'overdue' | 'upcoming'
  amountCents: number | null
  dueDate: string | null
}

type InstallmentRow = {
  n: number
  count: number
  state: SalePanelInstallment['state']
  amount_cents: number | null
  due_date: string | null
  entry_id: string
}

export type SalePanelResult = { ok: true; data: SalePanelData } | { ok: false; error: string }

type SaleRow = {
  id: string
  kind: 'package' | 'plan'
  sold_on: string
  valid_until: string | null
  period_end: string | null
  sales_owner_user_id: string | null
  cancelled_at: string | null
  updated_at: string
  service_id: string
  quantity: number
  payment_mode: PaymentMode
  payment_method: string | null
  created_by: string | null
  created_at: string
}

/** public.sale_amounts: só com sales.finance_view (sem a permissão, nenhuma linha). */
type SaleAmountsRow = {
  full_price_cents: number
  discount_cents: number
  total_cents: number
  unit_price_cents: number
}

type AdjustmentRow = {
  id: string
  created_at: string
  kind: SaleAdjustment['kind']
  actor_user_id: string | null
  before: Record<string, unknown>
  after: Record<string, unknown>
  reason: string
}

type AppointmentRow = {
  id: string
  starts_at: string
  status: SalePanelAppointment['status']
  service_id: string
  late_cancel: boolean
}

type DirectoryRow = { user_id: string; display_name: string | null; status: string }

/**
 * O que o painel da venda precisa além do que a lista já trouxe: validade, responsável atual,
 * os atendimentos da venda e a equipe ativa. Só lê.
 */
export async function getSalePanelData(
  renderedOrgId: string,
  saleId: string,
): Promise<SalePanelResult> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { ok: false, error: refusal }
  if (!(await checkPermission('sales.view')).allowed) return { ok: false, error: 'forbidden' }
  if (!uuid.safeParse(saleId).success) return { ok: false, error: 'notFound' }

  const client = await createSupabaseServerClient()
  if (!client) return { ok: false, error: 'forbidden' }

  // A equipe só é pedida a quem pode editar o responsável: quem só vê não a recebe.
  const canEdit = (await checkPermission('sales.edit')).allowed
  const seesMoney = (await checkPermission('sales.finance_view')).allowed
  const canReceive = (await checkPermission('finance.edit')).allowed

  const [sale, appointments, installments, directory, adjustments, amounts] = await Promise.all([
    client
      .from('sales')
      .select(
        'id, kind, sold_on, valid_until, period_end, sales_owner_user_id, cancelled_at, updated_at, service_id, quantity, payment_mode, payment_method, created_by, created_at',
      )
      .eq('id', saleId)
      .eq('organization_id', org.id)
      .maybeSingle(),
    client
      .from('appointments')
      .select('id, starts_at, status, service_id, late_cancel')
      .eq('organization_id', org.id)
      .eq('sale_id', saleId)
      .order('starts_at'),
    client.rpc('sale_installments', { p_org: org.id, p_sale_id: saleId }),
    canEdit ? client.rpc('org_directory', { p_org: org.id }) : Promise.resolve(null),
    // Pela função: valores antes/depois só com sales.finance_view (1.32-J3).
    client.rpc('sale_adjustment_list', { p_org: org.id, p_sale_id: saleId }),
    // Os valores não saem da tabela para a sessão: só pela função, com sales.finance_view (1.32-J3).
    seesMoney
      ? client.rpc('sale_amounts', { p_org: org.id, p_sale_id: saleId })
      : Promise.resolve(null),
  ])
  const failure =
    sale.error ??
    appointments.error ??
    installments.error ??
    directory?.error ??
    adjustments.error ??
    amounts?.error
  if (failure) {
    logError(new Error(`sales panel: ${failure.code ?? ''} ${failure.message}`), {
      route: 'sales',
      orgId: org.id,
    })
    return { ok: false, error: 'generic' }
  }
  if (!sale.data) return { ok: false, error: 'notFound' }

  const row = sale.data as SaleRow
  const money = ((amounts?.data ?? []) as SaleAmountsRow[])[0] ?? null
  const appts = (appointments.data ?? []) as AppointmentRow[]
  const serviceIds = [...new Set(appts.map((a) => a.service_id))]
  let names = new Map<string, string>()
  if (serviceIds.length > 0) {
    const services = await client
      .from('services')
      .select('id, name')
      .eq('organization_id', org.id)
      .in('id', serviceIds)
    if (services.error) {
      logError(new Error(`sales panel: ${services.error.code ?? ''} ${services.error.message}`), {
        route: 'sales',
        orgId: org.id,
      })
      return { ok: false, error: 'generic' }
    }
    names = new Map((services.data ?? []).map((s) => [s.id, s.name]))
  }

  // Só membros ativos podem ser escolhidos, mas o responsável de agora fica na lista mesmo que
  // tenha saído: sem isso, salvar só a validade o apagaria em silêncio.
  // Colega sem nome: texto de reserva (o banco não manda parte do e-mail sem "Ver equipe").
  const team = await withMemberNames((directory?.data ?? []) as DirectoryRow[])
  const members = canEdit
    ? team
        .filter((d) => d.status === 'active' || d.user_id === row.sales_owner_user_id)
        .map((d) => ({ id: d.user_id, name: d.display_name }))
    : []

  // Nomes de quem ajustou e dos profissionais do histórico (inclusive de quem já saiu da equipe).
  const adjustmentRows = (adjustments.data ?? []) as AdjustmentRow[]
  const idsForNames = new Set<string>()
  if (row.created_by) idsForNames.add(row.created_by)
  for (const a of adjustmentRows) {
    if (a.actor_user_id) idsForNames.add(a.actor_user_id)
    for (const side of [a.before, a.after]) {
      const id = side?.professional_user_id
      if (typeof id === 'string') idsForNames.add(id)
    }
  }
  let people = new Map<string, string>()
  if (idsForNames.size > 0) {
    const read = await client.rpc('member_names', {
      p_org: org.id,
      p_user_ids: [...idsForNames],
    })
    if (read.error) {
      logError(new Error(`sales panel: ${read.error.code ?? ''} ${read.error.message}`), {
        route: 'sales',
        orgId: org.id,
      })
      return { ok: false, error: 'generic' }
    }
    const unnamed = await unnamedMemberLabel()
    people = new Map(
      ((read.data ?? []) as { user_id: string; name: string | null }[]).map((p) => [
        p.user_id,
        p.name ?? unnamed,
      ]),
    )
  }
  const nameOf = (id: unknown) => (typeof id === 'string' ? (people.get(id) ?? null) : null)
  const cents = (v: unknown) => (typeof v === 'number' || typeof v === 'string' ? Number(v) : null)

  const panelInstallments = ((installments.data ?? []) as InstallmentRow[]).map((i) => ({
    entryId: i.entry_id,
    n: i.n,
    count: i.count,
    state: i.state,
    amountCents: i.amount_cents === null ? null : Number(i.amount_cents),
    dueDate: i.due_date,
  }))

  // Nome da forma de pagamento da venda (só para o Resumo; sem permissão de valores, oculto).
  let paymentMethodName: string | null = null
  if (seesMoney && row.payment_method) {
    const method = await client
      .from('org_payment_methods')
      .select('name')
      .eq('organization_id', org.id)
      .eq('method_key', row.payment_method)
      .maybeSingle()
    paymentMethodName = method.data?.name ?? null
  }
  const cancelledSale = row.cancelled_at !== null

  return {
    ok: true,
    data: {
      id: row.id,
      kind: row.kind,
      soldOn: row.sold_on,
      validUntil: row.valid_until,
      periodEnd: row.period_end,
      ownerUserId: row.sales_owner_user_id,
      createdBy: authorshipOf(
        row.created_by,
        row.created_at,
        new Map([...people].map(([id, name]) => [id, { name }])),
      ),
      cancelled: row.cancelled_at !== null,
      appointments: appts.map((a) => ({
        id: a.id,
        startsAt: a.starts_at,
        status: a.status,
        lateCancel: a.late_cancel,
        serviceName: names.get(a.service_id) ?? '',
      })),
      members,
      installments: panelInstallments,
      updatedAt: row.updated_at,
      adjustments: adjustmentRows.map((a) => ({
        id: a.id,
        at: a.created_at,
        kind: a.kind,
        actorName: nameOf(a.actor_user_id),
        fromProfessional: nameOf(a.before?.professional_user_id),
        toProfessional: nameOf(a.after?.professional_user_id),
        fromTotalCents: seesMoney ? cents(a.before?.total_cents) : null,
        toTotalCents: seesMoney ? cents(a.after?.total_cents) : null,
        fromQuantity: cents(a.before?.quantity),
        toQuantity: cents(a.after?.quantity),
        reason: a.reason,
      })),
      quantity: row.quantity,
      usedOrScheduled: appts.filter((a) =>
        appointmentOccupiesSale({ status: a.status, lateCancel: a.late_cancel }),
      ).length,
      fullPriceCents: money ? Number(money.full_price_cents) : null,
      discountCents: money ? Number(money.discount_cents) : null,
      totalCents: money ? Number(money.total_cents) : null,
      paymentMode: row.payment_mode,
      paymentMethodName,
      canAdjust: canEdit && !cancelledSale,
      canAdjustTotal: canEdit && seesMoney && !cancelledSale,
      canReceive: canReceive && seesMoney && !cancelledSale,
      serviceId: row.service_id,
    },
  }
}
