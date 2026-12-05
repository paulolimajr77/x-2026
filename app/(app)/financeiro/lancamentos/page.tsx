import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { FinanceView } from '@/components/finance/finance-view'
import type { CategoryOption, MethodOption } from '@/components/finance/shared'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import type { AuditOrigin } from '@/lib/audit/context'
import { authorshipStamp } from '@/lib/finance/authorship'
import { readMemberNames, readPatientNames } from '@/lib/finance/read'
import type { RecurrenceInterval } from '@/lib/finance/recurrence'
import type { DefaultCategoryKey, EntryKind, RecurrenceKind } from '@/lib/finance/schema'
import { readMonth, shiftMonth, todayIn, type EntryStatus } from '@/lib/finance/status'
import type { EarlierOverdue, FinanceEntry } from '@/lib/finance/view'
import { clinicPaymentMethods } from '@/lib/payment-methods'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// O banco devolve no máximo 1000 linhas por consulta: o mês é lido em páginas.
const PAGE_SIZE = 1000

type EntryRow = {
  id: string
  kind: EntryKind
  description: string
  amount_cents: number
  due_date: string
  category_id: string
  planned_method: string | null
  status: EntryStatus
  paid_at: string | null
  paid_method: string | null
  patient_id: string | null
  sale_id: string | null
  supplier_name: string | null
  installment_number: number | null
  installment_count: number | null
  recurrence_kind: RecurrenceKind
  recurrence_interval: RecurrenceInterval | null
  notes: string | null
  updated_at: string
  appointment_id: string | null
  created_by: string | null
  created_origin: AuditOrigin | null
  created_at: string
  paid_by: string | null
  paid_origin: AuditOrigin | null
}

// Financeiro › Lançamentos. Confere a clínica ativa e finance.view no servidor; o banco confere
// de novo (RLS). "Hoje" e o mês são os da clínica.
export default async function FinanceEntriesPage({
  searchParams,
}: {
  searchParams: Promise<{ mes?: string | string[] }>
}) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('finance.view')) notFound()

  const today = todayIn(org.timezone)
  const month = readMonth((await searchParams).mes, today)
  const db = await createSupabaseServerClient()
  const fail = (what: string, message: string) => {
    throw new Error(`Financeiro: falha ao ler ${what}: ${message}`)
  }

  const readEntries = async () => {
    const rows: EntryRow[] = []
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await db
        .from('finance_entries')
        .select(
          'id, kind, description, amount_cents, due_date, category_id, planned_method, status, paid_at, paid_method, patient_id, sale_id, supplier_name, installment_number, installment_count, recurrence_kind, recurrence_interval, notes, updated_at, appointment_id, created_by, created_origin, created_at, paid_by, paid_origin',
        )
        .eq('organization_id', org.id)
        .gte('due_date', `${month}-01`)
        .lt('due_date', `${shiftMonth(month, 1)}-01`)
        .order('due_date')
        .order('id')
        .range(from, from + PAGE_SIZE - 1)
      if (error) fail('os lançamentos', error.message)
      const page = (data ?? []) as EntryRow[]
      rows.push(...page)
      if (page.length < PAGE_SIZE) return rows
    }
  }

  const [rows, summary, earlier, categories, methods, t] = await Promise.all([
    readEntries(),
    db.rpc('finance_month_summary', { p_org: org.id, p_month: `${month}-01` }),
    db.rpc('finance_earlier_overdue', { p_org: org.id, p_month: `${month}-01` }),
    db
      .from('finance_categories')
      .select('id, kind, default_key, name, archived_at')
      .eq('organization_id', org.id)
      .order('created_at')
      .order('id'),
    db
      .from('org_payment_methods')
      .select('method_key, accepted, name')
      .eq('organization_id', org.id),
    getTranslations('paymentMethods'),
  ])
  if (summary.error) fail('o resumo', summary.error.message)
  if (earlier.error) fail('os vencidos anteriores', earlier.error.message)
  if (categories.error) fail('as categorias', categories.error.message)
  if (methods.error) fail('as formas de pagamento', methods.error.message)

  const [names, members] = await Promise.all([
    readPatientNames(
      db,
      org.id,
      rows.flatMap((r) => r.patient_id ?? []),
    ),
    readMemberNames(
      db,
      org.id,
      rows.flatMap((r) => [r.created_by, r.paid_by].filter((id) => id !== null)),
    ),
  ])
  const stamp = (iso: string) => authorshipStamp(iso, org.locale, org.timezone)

  const entries: FinanceEntry[] = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    description: r.description,
    amountCents: r.amount_cents,
    dueDate: r.due_date,
    categoryId: r.category_id,
    plannedMethod: r.planned_method,
    status: r.status,
    paidDay: r.paid_at ? todayIn(org.timezone, new Date(r.paid_at)) : null,
    paidMethod: r.paid_method,
    patientId: r.patient_id,
    saleId: r.sale_id,
    patientName: r.patient_id ? (names.get(r.patient_id) ?? null) : null,
    supplierName: r.supplier_name,
    installmentNumber: r.installment_number,
    installmentCount: r.installment_count,
    recurrenceKind: r.recurrence_kind,
    recurrenceInterval: r.recurrence_interval,
    notes: r.notes,
    updatedAt: r.updated_at,
    authorship: {
      createdBy: r.created_by ? (members.get(r.created_by) ?? null) : null,
      createdOrigin: r.created_origin,
      createdAt: stamp(r.created_at),
      paidBy: r.paid_by ? (members.get(r.paid_by) ?? null) : null,
      paidOrigin: r.paid_origin,
      paidAt: r.status === 'paid' && r.paid_at ? stamp(r.paid_at) : null,
      source: r.appointment_id
        ? ('appointment' as const)
        : r.sale_id
          ? ('sale' as const)
          : undefined,
    },
  }))

  const categoryOptions: CategoryOption[] = (
    (categories.data ?? []) as {
      id: string
      kind: EntryKind
      default_key: DefaultCategoryKey | null
      name: string | null
      archived_at: string | null
    }[]
  ).map((c) => ({
    id: c.id,
    kind: c.kind,
    defaultKey: c.default_key,
    name: c.name,
    archived: c.archived_at !== null,
  }))

  const methodOptions: MethodOption[] = clinicPaymentMethods(org.country, methods.data ?? []).map(
    (m) => ({
      key: m.key,
      label: m.name ?? t(m.key as Parameters<typeof t>[0]),
      accepted: m.accepted,
    }),
  )

  const totals = (
    summary.data as {
      receivable_cents: number
      payable_cents: number
      result_cents: number
      overdue_receivable_cents: number
      overdue_payable_cents: number
    }[]
  )[0]

  const earlierOverdue: Partial<Record<EntryKind, EarlierOverdue>> = {}
  for (const row of (earlier.data ?? []) as {
    kind: EntryKind
    overdue_count: number
    total_cents: number
    oldest_due: string
  }[]) {
    earlierOverdue[row.kind] = {
      count: row.overdue_count,
      totalCents: row.total_cents,
      oldestDue: row.oldest_due,
    }
  }

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
      <ClinicScope orgId={org.id}>
        <FinanceView
          // Trocar de mês recomeça os filtros e fecha o que estiver aberto.
          key={month}
          month={month}
          today={today}
          entries={entries}
          earlierOverdue={earlierOverdue}
          summary={{
            receivableCents: totals.receivable_cents,
            payableCents: totals.payable_cents,
            resultCents: totals.result_cents,
            overdueReceivableCents: totals.overdue_receivable_cents,
            overduePayableCents: totals.overdue_payable_cents,
          }}
          categories={categoryOptions}
          methods={methodOptions}
          money={{ currency: org.currency, locale: org.locale }}
          clinicName={org.name}
          // Só decide o que se mostra: cada ação confere de novo no servidor e no banco.
          can={{
            create: grants.has('finance.create'),
            edit: grants.has('finance.edit'),
            delete: grants.has('finance.delete'),
            viewPatients: grants.has('patients.view'),
            viewPatient: grants.has('patients.view'),
            viewSale: grants.has('sales.view') || grants.has('patients.packages_view'),
            receipt: grants.has('finance.view') || grants.has('patients.finance_view'),
          }}
        />
      </ClinicScope>
    </main>
  )
}
