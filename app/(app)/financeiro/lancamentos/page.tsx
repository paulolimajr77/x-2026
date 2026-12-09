import { notFound } from 'next/navigation'
import { FinanceView } from '@/components/finance/finance-view'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { authorIds, ENTRY_COLUMNS, toFinanceEntry, type EntryRow } from '@/lib/finance/entry-row'
import { loadCategoryOptions, loadMethodOptions } from '@/lib/finance/options'
import { readMemberNames, readPatientNames } from '@/lib/finance/read'
import type { EntryKind } from '@/lib/finance/schema'
import { readMonth, shiftMonth, todayIn } from '@/lib/finance/status'
import type { EarlierOverdue } from '@/lib/finance/view'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// O banco devolve no máximo 1000 linhas por consulta: o mês é lido em páginas.
const PAGE_SIZE = 1000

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
        .select(ENTRY_COLUMNS)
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

  const [rows, summary, earlier, categories, methods, settings, admin] = await Promise.all([
    readEntries(),
    db.rpc('finance_month_summary', { p_org: org.id, p_month: `${month}-01` }),
    db.rpc('finance_earlier_overdue', { p_org: org.id, p_month: `${month}-01` }),
    loadCategoryOptions(db, org.id),
    loadMethodOptions(db, org),
    db.from('org_settings').select('entry_reopen_days').eq('organization_id', org.id).maybeSingle(),
    db.rpc('is_clinic_admin', { p_org: org.id }),
  ])
  if (summary.error) fail('o resumo', summary.error.message)
  if (earlier.error) fail('os vencidos anteriores', earlier.error.message)
  if (settings.error) fail('o prazo para voltar a pendente', settings.error.message)
  if (admin.error) fail('o perfil de Administrador', admin.error.message)

  const [names, members] = await Promise.all([
    readPatientNames(
      db,
      org.id,
      rows.flatMap((r) => r.patient_id ?? []),
    ),
    readMemberNames(db, org.id, rows.flatMap(authorIds)),
  ])
  const entries = rows.map((r) =>
    toFinanceEntry(r, {
      patientName: r.patient_id ? (names.get(r.patient_id) ?? null) : null,
      members,
      org,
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
          categories={categories}
          methods={methods}
          money={{ currency: org.currency, locale: org.locale }}
          clinicName={org.name}
          // Sem linha da clínica em org_settings vale o padrão de fábrica (7 dias).
          reopen={{ days: settings.data?.entry_reopen_days ?? 7, admin: admin.data === true }}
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
