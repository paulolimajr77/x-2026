import { notFound } from 'next/navigation'
import { PatientRecordView } from '@/components/patients/record/patient-record-view'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { todayIn } from '@/lib/dates'
import { ageInYears, parseRecordParams } from '@/lib/patients/record'
import { createSupabaseServerClient } from '@/lib/supabase/server'

type PatientRow = {
  id: string
  full_name: string
  preferred_name: string | null
  phone_e164: string | null
  email: string | null
  status: 'active' | 'inactive'
  birth_date: string | null
  notes: string | null
  updated_at: string
}

type AppointmentRow = {
  id: string
  starts_at: string
  status: string
  service: { name: string } | null
  professional: { full_name: string } | null
}

type SaleRow = {
  id: string
  sold_on: string
  total_cents: number
  status: string
  service: { name: string } | null
  professional: { full_name: string } | null
}

type FinanceRow = {
  id: string
  kind: string
  description: string
  amount_cents: number
  due_date: string
  status: string
}

export default async function PatientRecordPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id } = await params
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('patients.view')) notFound()

  const db = await createSupabaseServerClient()
  const { data: patient, error } = await db
    .from('patients')
    .select('id, full_name, preferred_name, phone_e164, email, status, birth_date, notes, updated_at')
    .eq('organization_id', org.id)
    .eq('id', id)
    .is('archived_at', null)
    .maybeSingle()
  if (error) throw new Error(`Ficha: falha ao ler paciente: ${error.message}`)
  if (!patient) notFound()

  const canAppointments = grants.has('patients.appointments_view')
  const canFinance = grants.has('patients.finance_view')
  const canSalesView = grants.has('sales.view')
  const canPackages = grants.has('patients.packages_view')
  const canEdit = grants.has('patients.edit')
  const canArchive = grants.has('patients.archive')

  const allowedTabs: ('appointments' | 'finance' | 'sales')[] = []
  if (canAppointments) allowedTabs.push('appointments')
  if (canFinance) allowedTabs.push('finance')
  if (canSalesView) allowedTabs.push('sales')

  const state = parseRecordParams(await searchParams, allowedTabs.length ? allowedTabs : ['appointments'])

  const [summaryResult, appointmentsResult, salesResult, financeResult] = await Promise.all([
    db.rpc('patient_summary', { p_org: org.id, p_id: id }),
    canAppointments
      ? db
          .from('appointments')
          .select('id, starts_at, status, service:services(name), professional:profiles(full_name)')
          .eq('organization_id', org.id)
          .eq('patient_id', id)
          .order('starts_at', { ascending: state.order === 'asc' })
      : Promise.resolve({ data: [], error: null }),
    canSalesView
      ? db
          .from('sales')
          .select('id, sold_on, total_cents, status, service:services(name), professional:profiles(full_name)')
          .eq('organization_id', org.id)
          .eq('patient_id', id)
          .order('sold_on', { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    canFinance
      ? db
          .from('finance_entries')
          .select('id, kind, description, amount_cents, due_date, status')
          .eq('organization_id', org.id)
          .eq('patient_id', id)
          .order('due_date', { ascending: false })
      : Promise.resolve({ data: [], error: null }),
  ])

  const summary = (summaryResult.data ?? {}) as Record<string, unknown>

  const p = patient as PatientRow

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
      <ClinicScope orgId={org.id}>
        <PatientRecordView
          orgId={org.id}
          patient={{
            id: p.id,
            name: p.full_name,
            preferredName: p.preferred_name,
            phone: p.phone_e164,
            email: p.email,
            status: p.status,
            birthDate: p.birth_date,
            notes: p.notes,
            age: p.birth_date ? ageInYears(p.birth_date, todayIn(org.timezone)) : null,
            updatedAt: p.updated_at,
          }}
          summary={summary}
          appointments={(appointmentsResult.data ?? []) as AppointmentRow[]}
          sales={(salesResult.data ?? []) as SaleRow[]}
          finance={(financeResult.data ?? []) as FinanceRow[]}
          allowedTabs={allowedTabs}
          state={state}
          permissions={{
            canEdit,
            canArchive,
            canAppointments,
            canFinance,
            canSalesView,
            canPackages,
          }}
          country={org.country}
          timezone={org.timezone}
        />
      </ClinicScope>
    </main>
  )
}