import { notFound, redirect } from 'next/navigation'
import { PatientsView, type PatientListRow } from '@/components/patients/patients-view'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { loadScheduleOptions } from '@/lib/agenda/schedule-options'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { todayIn } from '@/lib/dates'
import { waChatLink } from '@/lib/finance/wa-link'
import { daysSince } from '@/lib/patients/last-visit'
import { parseListParams, PATIENT_PAGE_SIZE } from '@/lib/patients/list'
import { formatPhone } from '@/lib/patients/phone'
import { RETURN_PATH } from '@/lib/patients/return-queue'
import { sortChannels, type Insurance, type LeadChannel } from '@/lib/patients/schema'
import { loadSaleOptions } from '@/lib/sales/read'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'

type PatientListRpcRow = {
  id: string
  full_name: string
  preferred_name: string | null
  phone_e164: string | null
  email: string | null
  status: 'active' | 'inactive'
  last_visit_at: string | null
  has_appointments: boolean
  sessions_remaining: number | null
  sessions_total: number | null
  plan_name: string | null
  plan_sold_on: string | null
  plan_others: number | null
  total_count: number | string
}

type PatientIndicatorRpcRow = {
  active: number
  need_return: number
  with_appointments: number
  new_this_month: number
}

// Pacientes (lista completa, tarefa 1.9). A clínica é sempre a ativa da sessão, nunca a da URL;
// patients.view é conferida aqui e de novo no banco. Arquivados não aparecem.
export default async function PatientsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('patients.view')) notFound()

  const { q, filter, page } = parseListParams(await searchParams)
  // O endereço antigo do filtro de retorno leva à tela da fila.
  if (filter === 'need_return') redirect(RETURN_PATH)
  const offset = (page - 1) * PATIENT_PAGE_SIZE

  const db = await createSupabaseServerClient()
  const [listResult, indicatorResult, channels, insurances] = await Promise.all([
    db.rpc('patient_list', {
      p_org: org.id,
      p_filter: filter,
      p_query: q === '' ? null : q,
      p_limit: PATIENT_PAGE_SIZE,
      p_offset: offset,
    }),
    db.rpc('patient_indicators', { p_org: org.id }),
    db
      .from('lead_channels')
      .select('id, default_key, name, archived_at')
      .eq('organization_id', org.id)
      .order('name'),
    db.from('insurances').select('id, name, active').eq('organization_id', org.id).order('name'),
  ])
  const failure = listResult.error ?? indicatorResult.error ?? channels.error ?? insurances.error
  if (failure) throw new Error(`Pacientes: falha ao ler: ${failure.message}`)

  const rows = (listResult.data ?? []) as PatientListRpcRow[]
  const total = rows.length > 0 ? Number(rows[0].total_count) : 0
  const indicator = ((indicatorResult.data ?? []) as PatientIndicatorRpcRow[])[0]

  // Lista vazia sem busca: "nenhum paciente ainda" só quando não há mesmo nenhum (sob RLS).
  let hasPatients = rows.length > 0 || q !== '' || page > 1
  if (!hasPatients) {
    const { count, error } = await db
      .from('patients')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', org.id)
      .is('archived_at', null)
    if (error) throw new Error(`Pacientes: falha ao contar: ${error.message}`)
    hasPatients = (count ?? 0) > 0
  }

  // Quem responde pelos dependentes da página (pode não estar nela). A leitura é sob RLS; quando
  // o responsável não é visível para quem olha, o nome simplesmente não aparece.
  const responsibleOf = new Map<string, string>()
  const names = new Map<string, string>()
  if (rows.length > 0) {
    const { data: pagePatients, error: pageError } = await db
      .from('patients')
      .select('id, responsible_patient_id')
      .eq('organization_id', org.id)
      .in(
        'id',
        rows.map((p) => p.id),
      )
    if (pageError) throw new Error(`Pacientes: falha ao ler responsáveis: ${pageError.message}`)
    for (const p of pagePatients as { id: string; responsible_patient_id: string | null }[]) {
      if (p.responsible_patient_id) responsibleOf.set(p.id, p.responsible_patient_id)
    }
    const ids = [...new Set(responsibleOf.values())]
    if (ids.length > 0) {
      const { data, error } = await db
        .from('patients')
        .select('id, full_name')
        .eq('organization_id', org.id)
        .in('id', ids)
      if (error) throw new Error(`Pacientes: falha ao ler responsáveis: ${error.message}`)
      for (const p of data as { id: string; full_name: string }[]) names.set(p.id, p.full_name)
    }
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

  const now = new Date()
  const list: PatientListRow[] = rows.map((p) => ({
    id: p.id,
    name: p.full_name,
    phone: p.phone_e164 ? formatPhone(p.phone_e164) : null,
    phoneE164: p.phone_e164,
    whatsappHref: p.phone_e164 ? waChatLink(p.phone_e164) : null,
    email: p.email,
    status: p.status,
    responsibleName: responsibleOf.has(p.id)
      ? (names.get(responsibleOf.get(p.id) ?? '') ?? null)
      : null,
    lastVisitDays: p.last_visit_at ? daysSince(new Date(p.last_visit_at), now, org.timezone) : null,
    hasAppointments: p.has_appointments,
    sessionsRemaining: p.sessions_remaining,
    sessionsTotal: p.sessions_total,
    planName: p.plan_name,
    planSoldOn: p.plan_sold_on,
    planOthers: p.plan_others,
  }))

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
      <ClinicScope orgId={org.id}>
        <PatientsView
          patients={list}
          total={total}
          query={q}
          filter={filter}
          page={page}
          indicators={{
            active: indicator?.active ?? 0,
            needReturn: indicator?.need_return ?? 0,
            withAppointments: indicator?.with_appointments ?? 0,
            newThisMonth: indicator?.new_this_month ?? 0,
          }}
          hasPatients={hasPatients}
          canCreate={grants.has('patients.create')}
          canRequestData={grants.has('patients.edit')}
          canSeePackages={grants.has('patients.packages_view')}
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
