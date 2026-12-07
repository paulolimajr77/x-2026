'use server'
// Ações de servidor da lista de vendas. Cada uma confere a clínica ativa (getOrgForWrite; o id da
// tela só é comparado, nunca gravado), a permissão e a forma dos dados. O banco confere de novo
// (RLS e os gatilhos de public.sales): mudar o responsável e a validade é o único update que
// app.sales_before_update aceita, e o responsável tem de ser membro ativo da clínica.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { isCivilDay } from '@/lib/finance/schema'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient, createSupabaseServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'

export type SaleUpdateState = { ok: boolean; error: string | null }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuid = z.string().regex(UUID_RE)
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
  if (!UUID_RE.test(saleId)) return fail('invalidValue')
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

export type SalePanelAppointment = {
  id: string
  /** Instante do atendimento, ISO. */
  startsAt: string
  status: 'scheduled' | 'done' | 'cancelled' | 'no_show'
  serviceName: string
}

export type SalePanelData = {
  id: string
  kind: 'package' | 'plan'
  soldOn: string
  validUntil: string | null
  periodEnd: string | null
  ownerUserId: string | null
  cancelled: boolean
  /** Atendimentos que a pessoa pode ver (a RLS da agenda decide). */
  appointments: SalePanelAppointment[]
  /** A equipe ativa (mais o responsável de agora), só para quem edita; senão vazia. */
  members: { id: string; name: string }[]
  /** As parcelas; valor e vencimento nulos sem `sales.finance_view`. */
  installments: SalePanelInstallment[]
}

export type SalePanelInstallment = {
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
}

type AppointmentRow = {
  id: string
  starts_at: string
  status: SalePanelAppointment['status']
  service_id: string
}

type DirectoryRow = { user_id: string; display_name: string; status: string }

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
  if (!UUID_RE.test(saleId)) return { ok: false, error: 'notFound' }

  const client = await createSupabaseServerClient()
  if (!client) return { ok: false, error: 'forbidden' }

  // A equipe só é pedida a quem pode editar o responsável: quem só vê não a recebe.
  const canEdit = (await checkPermission('sales.edit')).allowed

  const [sale, appointments, installments, directory] = await Promise.all([
    client
      .from('sales')
      .select('id, kind, sold_on, valid_until, period_end, sales_owner_user_id, cancelled_at')
      .eq('id', saleId)
      .eq('organization_id', org.id)
      .maybeSingle(),
    client
      .from('appointments')
      .select('id, starts_at, status, service_id')
      .eq('organization_id', org.id)
      .eq('sale_id', saleId)
      .order('starts_at'),
    client.rpc('sale_installments', { p_org: org.id, p_sale_id: saleId }),
    canEdit ? client.rpc('org_directory', { p_org: org.id }) : Promise.resolve(null),
  ])
  const failure = sale.error ?? appointments.error ?? installments.error ?? directory?.error
  if (failure) {
    logError(new Error(`sales panel: ${failure.code ?? ''} ${failure.message}`), {
      route: 'sales',
      orgId: org.id,
    })
    return { ok: false, error: 'generic' }
  }
  if (!sale.data) return { ok: false, error: 'notFound' }

  const row = sale.data as SaleRow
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
  const members = ((directory?.data ?? []) as DirectoryRow[])
    .filter((d) => d.status === 'active' || d.user_id === row.sales_owner_user_id)
    .map((d) => ({ id: d.user_id, name: d.display_name }))

  return {
    ok: true,
    data: {
      id: row.id,
      kind: row.kind,
      soldOn: row.sold_on,
      validUntil: row.valid_until,
      periodEnd: row.period_end,
      ownerUserId: row.sales_owner_user_id,
      cancelled: row.cancelled_at !== null,
      appointments: appts.map((a) => ({
        id: a.id,
        startsAt: a.starts_at,
        status: a.status,
        serviceName: names.get(a.service_id) ?? '',
      })),
      members,
      installments: ((installments.data ?? []) as InstallmentRow[]).map((i) => ({
        n: i.n,
        count: i.count,
        state: i.state,
        amountCents: i.amount_cents === null ? null : Number(i.amount_cents),
        dueDate: i.due_date,
      })),
    },
  }
}
