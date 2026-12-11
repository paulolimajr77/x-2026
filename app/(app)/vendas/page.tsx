import { notFound } from 'next/navigation'
import { SalesView, type SalesRow } from '@/components/sales/sales-view'
import type { SalesSummary } from '@/components/sales/summary-cards'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { todayIn } from '@/lib/dates'
import { readMemberNames } from '@/lib/finance/read'
import { loadSaleOptions } from '@/lib/sales/read'
import { monthBounds, parseSalesParams, SALES_LIST_LIMIT } from '@/lib/sales/list-view'
import { loadScheduleOptions } from '@/lib/agenda/schedule-options'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'

type SalesMonthRpcRow = {
  sale_id: string
  patient_id: string | null
  patient_name: string | null
  service_name: string
  kind: 'package' | 'plan'
  quantity: number
  remaining: number
  unscheduled: number
  total_cents: number | null
  open_cents: number | null
  status: 'cancelled' | 'paid' | 'open' | 'no_charge'
  sold_on: string
  owner_name: string | null
}

type SalesSummaryRpcRow = {
  sold_cents: number | null
  sold_count: number
  open_cents: number | null
  paid_count: number
  paid_cents: number | null
  unscheduled_sessions: number
}

// Vendas (doc 12 §6/§51). Confere a clínica ativa e sales.view no servidor; o banco confere de
// novo (RLS e as funções). A clínica nunca vem da URL; o mês, o cartão, o tipo e a busca, sim.
export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('sales.view')) notFound()

  const today = todayIn(org.timezone)
  const state = parseSalesParams(await searchParams, today)
  const bounds = monthBounds(state.month)
  const month = bounds.first

  const db = await createSupabaseServerClient()
  const [rowsResult, summaryResult] = await Promise.all([
    db.rpc('sales_month', {
      p_org: org.id,
      p_month: month,
      p_query: state.q === '' ? undefined : state.q,
    }),
    db.rpc('sales_month_summary', { p_org: org.id, p_month: month }),
  ])
  const failure = rowsResult.error ?? summaryResult.error
  if (failure) throw new Error(`Vendas: falha ao ler a lista: ${failure.message}`)

  const monthRows = (rowsResult.data ?? []) as SalesMonthRpcRow[]
  // Quem registrou cada venda (1.46): o RPC só devolve o responsável. Por mês, não por lista de ids
  // (mil ids estourariam o tamanho do endereço).
  const authors = new Map<string, string>()
  if (monthRows.length > 0) {
    const created = await db
      .from('sales')
      .select('id, created_by')
      .eq('organization_id', org.id)
      .gte('sold_on', bounds.first)
      .lt('sold_on', bounds.next)
      .limit(SALES_LIST_LIMIT)
    if (created.error) {
      throw new Error(`Vendas: falha ao ler quem registrou: ${created.error.message}`)
    }
    for (const sale of created.data ?? [])
      if (sale.created_by) authors.set(sale.id, sale.created_by)
  }
  const authorNames = await readMemberNames(db, org.id, [...authors.values()])

  const sales: SalesRow[] = monthRows.map((row) => ({
    saleId: row.sale_id,
    patientId: row.patient_id,
    patientName: row.patient_name,
    serviceName: row.service_name,
    kind: row.kind,
    quantity: row.quantity,
    remaining: row.remaining,
    unscheduled: row.unscheduled,
    totalCents: row.total_cents === null ? null : Number(row.total_cents),
    openCents: row.open_cents === null ? null : Number(row.open_cents),
    status: row.status,
    soldOn: row.sold_on,
    ownerName: row.owner_name,
    registeredByName: authorNames.get(authors.get(row.sale_id) ?? '')?.name ?? null,
  }))

  const totals = ((summaryResult.data ?? []) as SalesSummaryRpcRow[])[0]
  const cents = (value: number | null | undefined) =>
    value === null || value === undefined ? null : Number(value)
  const summary: SalesSummary = {
    soldCents: cents(totals?.sold_cents),
    soldCount: totals?.sold_count ?? 0,
    openCents: cents(totals?.open_cents),
    paidCount: totals?.paid_count ?? 0,
    paidCents: cents(totals?.paid_cents),
    unscheduledSessions: totals?.unscheduled_sessions ?? 0,
  }

  // "Agendar" no painel da venda (1.29): só para quem marca atendimento.
  const user = grants.has('agenda.create') ? await getSessionUser() : null
  const scheduleOptions = user ? await loadScheduleOptions(db, org, user.id, grants) : null
  const options = grants.has('sales.create')
    ? await loadSaleOptions(db, org, {
        schedule: grants.has('agenda.create'),
        createPatient: grants.has('patients.create'),
        manageLists: grants.has('clinic_settings.profile_edit'),
      })
    : null

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
      <ClinicScope orgId={org.id}>
        <SalesView
          sales={sales}
          truncated={sales.length >= SALES_LIST_LIMIT}
          summary={summary}
          state={state}
          today={today}
          timezone={org.timezone}
          showMoney={grants.has('sales.finance_view')}
          canEdit={grants.has('sales.edit')}
          canCancel={grants.has('sales.cancel')}
          options={options}
          scheduleOptions={scheduleOptions}
          money={{ currency: org.currency, locale: org.locale }}
        />
      </ClinicScope>
    </main>
  )
}
