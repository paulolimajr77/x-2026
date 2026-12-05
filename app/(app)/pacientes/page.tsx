import { notFound } from 'next/navigation'
import { PatientsView, type PatientListRow } from '@/components/patients/patients-view'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { loadScheduleOptions } from '@/lib/agenda/schedule-options'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { todayIn } from '@/lib/dates'
import { formatPhone } from '@/lib/patients/phone'
import { sortChannels, type Insurance, type LeadChannel } from '@/lib/patients/schema'
import { patientSearchFilter } from '@/lib/patients/search'
import { loadSaleOptions } from '@/lib/sales/read'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'

const PAGE_SIZE = 50

type PatientRow = {
  id: string
  full_name: string
  phone_e164: string | null
  email: string | null
  status: 'active' | 'inactive'
  responsible_patient_id: string | null
}

// Pacientes (lista simples; a completa é a tarefa 1.9). Confere a clínica ativa e
// patients.view no servidor; o banco confere de novo (RLS). Arquivados não aparecem.
export default async function PatientsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>
}) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('patients.view')) notFound()

  const params = await searchParams
  const q = (typeof params.q === 'string' ? params.q : '').trim().slice(0, 120)

  const db = await createSupabaseServerClient()
  let query = db
    .from('patients')
    .select('id, full_name, phone_e164, email, status, responsible_patient_id', { count: 'exact' })
    .eq('organization_id', org.id)
    .is('archived_at', null)
  const filter = patientSearchFilter(q)
  if (filter) query = query.ilike(filter.column, filter.pattern)
  const [patients, channels, insurances] = await Promise.all([
    query.order('full_name').order('id').limit(PAGE_SIZE),
    db
      .from('lead_channels')
      .select('id, default_key, name, archived_at')
      .eq('organization_id', org.id)
      .order('name'),
    db.from('insurances').select('id, name, active').eq('organization_id', org.id).order('name'),
  ])
  const failure = patients.error ?? channels.error ?? insurances.error
  if (failure) throw new Error(`Pacientes: falha ao ler: ${failure.message}`)
  const rows = (patients.data ?? []) as PatientRow[]

  // Nome de quem responde pelos dependentes da página (pode não estar nela).
  const responsibleIds = [...new Set(rows.flatMap((p) => p.responsible_patient_id ?? []))]
  const names = new Map<string, string>()
  if (responsibleIds.length > 0) {
    const { data, error } = await db
      .from('patients')
      .select('id, full_name')
      .eq('organization_id', org.id)
      .in('id', responsibleIds)
    if (error) throw new Error(`Pacientes: falha ao ler responsáveis: ${error.message}`)
    for (const p of data as { id: string; full_name: string }[]) names.set(p.id, p.full_name)
  }

  // Só quem registra vendas recebe o painel "Nova venda" (no "…" da linha).
  const saleOptions = grants.has('sales.create')
    ? await loadSaleOptions(db, org, {
        schedule: grants.has('agenda.create'),
        createPatient: grants.has('patients.create'),
        manageLists: grants.has('clinic_settings.profile_edit'),
      })
    : null

  // E quem agenda recebe o formulário "Agendar atendimento".
  const user = await getSessionUser()
  const scheduleOptions = user ? await loadScheduleOptions(db, org, user.id, grants) : null

  const list: PatientListRow[] = rows.map((p) => ({
    id: p.id,
    name: p.full_name,
    phone: p.phone_e164 ? formatPhone(p.phone_e164) : null,
    email: p.email,
    status: p.status,
    responsibleName: p.responsible_patient_id
      ? (names.get(p.responsible_patient_id) ?? null)
      : null,
  }))

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
      <ClinicScope orgId={org.id}>
        <PatientsView
          patients={list}
          total={patients.count ?? list.length}
          query={q}
          canCreate={grants.has('patients.create')}
          canManageLists={grants.has('clinic_settings.profile_edit')}
          country={org.country}
          today={todayIn(org.timezone)}
          channels={sortChannels((channels.data ?? []) as LeadChannel[])}
          insurances={(insurances.data ?? []) as Insurance[]}
          saleOptions={saleOptions}
          scheduleOptions={scheduleOptions}
        />
      </ClinicScope>
    </main>
  )
}
