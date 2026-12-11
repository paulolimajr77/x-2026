import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { PatientEditPanel } from '@/components/patients/record/patient-edit'
import { RecordQuickActions } from '@/components/patients/record/quick-actions'
import { PatientRecordView } from '@/components/patients/record/patient-record-view'
import type { RecordRow } from '@/components/patients/record/record-tabs'
import type { SalesRow } from '@/components/sales/sales-table'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { needsReason } from '@/lib/agenda/status-reason'
import { loadScheduleOptions } from '@/lib/agenda/schedule-options'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { authorshipOf } from '@/lib/authorship'
import { readMemberNames } from '@/lib/finance/read'
import {
  formatCivilDate,
  formatInstant,
  formatRelative,
  todayIn,
  type InstantPreset,
} from '@/lib/dates'
import { formatMoney } from '@/lib/money'
import { readPatientEdit } from '@/lib/patients/edit-data'
import type { FinanceEntryRow, FinanceGroupKey } from '@/lib/patients/finance-groups'
import { maskTaxId } from '@/lib/patients/mask'
import { activePackages, daysBetween } from '@/lib/patients/packages'
import { formatPhone } from '@/lib/patients/phone'
import { ageInYears, parseRecordParams, type PatientRecordTab } from '@/lib/patients/record'
import { readRecordLinks, readSaleSessions } from '@/lib/patients/record-details'
import { sessionOrdinal } from '@/lib/patients/session-ordinal'
import { loadSaleOptions } from '@/lib/sales/read'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'
import { withMemberNames } from '@/lib/team/member-name'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LIMIT = 200

type PatientSaleRow = {
  sale_id: string
  sold_on: string
  service_name: string
  kind: 'package' | 'plan'
  quantity: number
  remaining: number
  total_cents: number | string | null
  open_cents: number | string | null
  status: 'paid' | 'open' | 'cancelled' | 'no_charge'
  owner_name: string | null
}

type Summary = {
  next_appointment?: {
    starts_at: string
    service: string | null
    professional_user_id: string
  } | null
  last_visit?: string | null
  sales?: {
    sale_id: string
    service: string
    remaining: number
    quantity: number
    done: number
    scheduled: number
    valid_until: string | null
  }[]
  finance_open_cents?: number
  finance_overdue_cents?: number
  finance_overdue_count?: number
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
  if (!org || !UUID_RE.test(id)) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('patients.view')) notFound()

  const db = await createSupabaseServerClient()
  const { data: patient, error } = await db
    .from('patients')
    .select(
      'id, full_name, preferred_name, phone_e164, status, birth_date, tax_id, created_at, updated_at, origin_channel_id, insurance_id, insurance_number, responsible_patient_id, responsible_relationship, created_by',
    )
    .eq('organization_id', org.id)
    .eq('id', id)
    .is('archived_at', null)
    .maybeSingle()
  if (error) throw new Error(`Ficha: falha ao ler paciente: ${error.message}`)
  if (!patient) notFound()

  const allowedTabs: PatientRecordTab[] = []
  if (grants.has('patients.appointments_view') && grants.has('agenda.view'))
    allowedTabs.push('appointments')
  if (grants.has('patients.finance_view')) allowedTabs.push('finance')
  if (grants.has('sales.view')) allowedTabs.push('sales')
  const query = await searchParams
  const state = parseRecordParams(query, allowedTabs)
  const editing =
    query.editar === '1' && grants.has('patients.edit')
      ? await readPatientEdit(db, org.id, id, (await getTranslations('patients'))('record.hidden'))
      : null
  const tab = allowedTabs.includes(state.tab) ? state.tab : null
  const instant = (at: Date | string, preset: InstantPreset) =>
    formatInstant(at, org.locale, org.timezone, preset)
  const today = todayIn(org.timezone)
  // "15/12 · 11:00"; fora do ano atual, com o ano.
  const when = (iso: string) => {
    const date = new Date(iso)
    const sameYear = todayIn(org.timezone, date).slice(0, 4) === today.slice(0, 4)
    return `${instant(date, sameYear ? 'dayMonth' : 'dayMonthYear')} · ${instant(date, 'time')}`
  }
  // Datas sem hora (AAAA-MM-DD) são dia civil: formatadas em UTC para não mudar de dia.
  const day = (value: string) => formatCivilDate(value, org.locale, 'dayMonthYear')
  const money = (cents: number) => formatMoney(cents, org.currency, org.locale)
  const fail = (what: string, message: string) => {
    throw new Error(`Ficha: falha ao ler ${what}: ${message}`)
  }
  const summaryResult = await db.rpc('patient_summary', { p_org: org.id, p_id: id })
  if (summaryResult.error) fail('o resumo', summaryResult.error.message)
  const summary = (summaryResult.data ?? {}) as Summary
  const scope = await db.rpc('permission_scope', { p_org: org.id, p_key: 'agenda.view' })
  if (scope.error) fail('o alcance da agenda', scope.error.message)
  const wholeAgenda = scope.data === 'team'

  const t = await getTranslations('patients')
  let directoryNames: Promise<Map<string, string>> | null = null
  const teamNames = () => (directoryNames ??= readTeamNames())
  const readTeamNames = async () => {
    const directory = await db.rpc('org_directory', { p_org: org.id })
    if (directory.error) fail('a equipe', directory.error.message)
    return new Map(
      (
        await withMemberNames(
          (directory.data ?? []) as { user_id: string; display_name: string | null }[],
        )
      ).map((m) => [m.user_id, m.display_name]),
    )
  }

  let notice: string | null = null
  let rows: RecordRow[] = []
  // Contagem mostrada no topo da aba; nula quando a lista é parcial.
  let total: number | null = null
  // Totais e contagens das faixas vêm do banco inteiro, não das linhas mostradas.
  const totals: Partial<Record<FinanceGroupKey, string>> = {}
  const counts: Partial<Record<FinanceGroupKey, number>> = {}
  // O Financeiro tem linha própria (descrição, vencimento, recebimento e valor), não colunas.
  let financeRows: FinanceEntryRow[] = []
  let truncated = false
  const saleRows: Record<string, SalesRow> = {}
  if (tab === 'appointments') {
    const [list, names] = await Promise.all([
      db
        .from('appointments')
        .select(
          'id, starts_at, updated_at, status, late_cancel, charge_kind, sale_id, professional_user_id, service:services(name), room:rooms(name), reason:appointment_status_reasons(label)',
          { count: 'exact' },
        )
        .eq('organization_id', org.id)
        .eq('patient_id', id)
        .order('starts_at', { ascending: state.order === 'asc' })
        .limit(LIMIT),
      teamNames(),
    ])
    if (list.error) fail('os atendimentos', list.error.message)
    const count = list.count ?? 0
    truncated = count > LIMIT
    const noReason = (await getTranslations('agenda.reason'))('none')
    // Com a agenda "só a minha" a lista é parcial: sem número, e a tela avisa.
    const whole = wholeAgenda
    if (!whole) notice = t('record.partial')
    else total = count
    // Com a lista parcial não há "N de M": a pessoa lê só "Pacote" ou "Plano".
    const packs =
      whole && (list.data ?? []).some((a) => a.sale_id)
        ? await readSaleSessions(db, org.id, id)
        : null
    const chargeHint = (a: { id: string; sale_id: string | null; charge_kind: string }) => {
      const quantity = a.sale_id ? packs?.quantities.get(a.sale_id) : undefined
      const position = quantity && packs ? sessionOrdinal(packs.sessions, a.id) : null
      if (position && (a.charge_kind === 'package' || a.charge_kind === 'plan'))
        return t(`record.${a.charge_kind}Of`, { position, quantity: quantity as number })
      return t(`record.charge_${a.charge_kind as 'single'}`)
    }
    rows = (list.data ?? []).map((a, index) => ({
      id: a.id as string,
      // Número do atendimento do paciente: 1 = o mais antigo.
      cells: [
        when(a.starts_at as string),
        whole ? String(state.order === 'asc' ? index + 1 : count - index) : '—',
        names.get(a.professional_user_id as string) ?? '—',
        a.service?.name ?? '—',
        a.room?.name ?? '—',
      ],
      status: a.late_cancel ? 'late_cancelled' : (a.status as string),
      hint: chargeHint(a),
      reason: needsReason(a.status as string) ? (a.reason?.label ?? noReason) : undefined,
      bulk:
        a.status === 'scheduled' && new Date(a.starts_at as string) > new Date()
          ? { updatedAt: a.updated_at as string }
          : undefined,
    }))
  } else if (tab === 'finance') {
    const entries = () =>
      db
        .from('finance_entries')
        .select(
          'id, description, amount_cents, due_date, status, paid_at, appointment_id, sale_id',
          { count: 'exact' },
        )
        .eq('organization_id', org.id)
        .eq('patient_id', id)
        .eq('kind', 'income')
    const [overdue, upcoming, others] = await Promise.all([
      // Vencidas e a vencer em listas separadas: com uma só, a lista cortada em 200 engoliria
      // a faixa "A vencer" inteira quando houvesse muitas vencidas. As duas pela data mais antiga.
      entries()
        .eq('status', 'pending')
        .lt('due_date', today)
        .order('due_date', { ascending: true })
        .limit(LIMIT),
      entries()
        .eq('status', 'pending')
        .gte('due_date', today)
        .order('due_date', { ascending: true })
        .limit(LIMIT),
      entries().neq('status', 'pending').order('due_date', { ascending: false }).limit(LIMIT),
    ])
    for (const list of [overdue, upcoming, others]) {
      if (list.error) fail('o financeiro', list.error.message)
    }
    total = (overdue.count ?? 0) + (upcoming.count ?? 0) + (others.count ?? 0)
    const overdueCents = summary.finance_overdue_cents ?? 0
    const overdueCount = summary.finance_overdue_count ?? 0
    totals.overdue = money(overdueCents)
    totals.upcoming = money((summary.finance_open_cents ?? 0) - overdueCents)
    counts.overdue = overdueCount
    counts.upcoming = upcoming.count ?? 0
    counts.paid = others.count ?? 0
    // Total das pagas só quando todas vieram (nunca a soma de uma lista cortada).
    if ((others.count ?? 0) <= LIMIT) {
      totals.paid = money(
        (others.data ?? [])
          .filter((f) => f.status === 'paid')
          .reduce((sum, f) => sum + Number(f.amount_cents), 0),
      )
    }
    truncated = [overdue.count, upcoming.count, others.count].some((count) => (count ?? 0) > LIMIT)
    financeRows = [...(overdue.data ?? []), ...(upcoming.data ?? []), ...(others.data ?? [])].map(
      (f) => ({
        id: f.id as string,
        description: f.description as string,
        amount: money(f.amount_cents as number),
        dueDate: f.due_date as string,
        due: day(f.due_date as string),
        // O recebimento é hora: mostrado no fuso da clínica.
        paidOn: f.paid_at ? instant(f.paid_at as string, 'dayMonthYear') : null,
        status: f.status as FinanceEntryRow['status'],
        single: Boolean(f.appointment_id) && !f.sale_id,
      }),
    )
  } else if (tab === 'sales') {
    // A situação vem do banco (app.sale_payment_status), a mesma da lista de vendas (1.29).
    const list = await db.rpc('patient_sales', { p_org: org.id, p_patient_id: id })
    if (list.error) fail('as vendas', list.error.message)
    const all = (list.data ?? []) as PatientSaleRow[]
    // A coluna Data é ordenável na ficha (1.37b): a ordem vale para a lista da aba.
    const sorted = [...all].sort((a, b) =>
      state.order === 'asc'
        ? a.sold_on.localeCompare(b.sold_on)
        : b.sold_on.localeCompare(a.sold_on),
    )
    total = sorted.length
    truncated = total > LIMIT
    const shown = sorted.slice(0, LIMIT)
    rows = shown.map((s) => ({
      id: s.sale_id,
      cells: [
        day(s.sold_on),
        s.service_name,
        s.owner_name ?? '—',
        s.total_cents === null ? '—' : money(Number(s.total_cents)),
      ],
      status: `sale_${s.status}`,
    }))
    for (const s of shown) {
      saleRows[s.sale_id] = {
        saleId: s.sale_id,
        patientId: patient.id as string,
        patientName: patient.full_name as string,
        serviceName: s.service_name,
        kind: s.kind,
        quantity: s.quantity,
        remaining: s.remaining,
        unscheduled: 0,
        totalCents: s.total_cents === null ? null : Number(s.total_cents),
        openCents: s.open_cents === null ? null : Number(s.open_cents),
        status: s.status,
        soldOn: s.sold_on,
        ownerName: s.owner_name,
      }
    }
  }

  if (truncated)
    notice = [notice, t('record.truncated', { count: LIMIT })].filter(Boolean).join(' ')

  // Sem ver toda a agenda não há número: a trava do banco recusa e a tela diz o motivo.
  let openAppointments = 0
  if (wholeAgenda) {
    const open = await db
      .from('appointments')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', org.id)
      .eq('patient_id', id)
      .in('status', ['scheduled', 'pending_payment'])
    if (open.error) fail('os atendimentos em aberto', open.error.message)
    openAppointments = open.count ?? 0
  }

  const links = await readRecordLinks(db, org.id, patient as never)
  const user = await getSessionUser()
  const scheduleOptions = user ? await loadScheduleOptions(db, org, user.id, grants) : null
  const saleOptions = grants.has('sales.create')
    ? await loadSaleOptions(db, org, {
        schedule: grants.has('agenda.create'),
        createPatient: grants.has('patients.create'),
        manageLists: grants.has('clinic_settings.profile_edit'),
      })
    : null

  const by = patient.created_by ? [patient.created_by] : []
  const authors = await readMemberNames(db, org.id, by)
  const made = authorshipOf(patient.created_by, patient.created_at, authors)
  const facts = {
    createdBy: made && { byName: made.byName, date: instant(made.at, 'dayMonthYear') },
    origin: links.origin
      ? links.origin.key
        ? t(`channels.keys.${links.origin.key}` as 'channels.keys.referral')
        : links.origin.name
      : null,
    dependents: links.dependents,
    responsible: links.responsible
      ? {
          id: links.responsible.id,
          name: [
            links.responsible.name,
            links.responsible.relationship
              ? t(`relationships.${links.responsible.relationship}` as 'relationships.other')
              : null,
          ]
            .filter(Boolean)
            .join(' · '),
        }
      : null,
    insurance: links.insurance
      ? {
          label: t('form.fields.insurance'),
          // Com o número (1.10c): "SNS · N.º 123456789", para quem fatura a consulta.
          value: patient.insurance_number
            ? t('record.insuranceWithNumber', {
                insurance: links.insurance,
                number: patient.insurance_number,
              })
            : links.insurance,
        }
      : null,
  }

  const taxId = (patient.tax_id as string | null) ?? null
  const kind =
    org.country === 'PT'
      ? 'nif'
      : (taxId ?? '').replace(/[\s.\-/]/g, '').length > 11
        ? 'cnpj'
        : 'cpf'
  const birth = (patient.birth_date as string | null) ?? null

  const next = summary.next_appointment
  // "Hoje, 11:00" e "Amanhã, 11:00" pelo dia da clínica; nos outros dias, a data.
  const nextWhen = (iso: string) => {
    const date = new Date(iso)
    const days = daysBetween(today, todayIn(org.timezone, date))
    if (days === 0) return t('record.todayAt', { time: instant(date, 'time') })
    if (days === 1) return t('record.tomorrowAt', { time: instant(date, 'time') })
    return instant(date, 'weekdayDayMonthTime')
  }
  const nextProfessional = next ? (await teamNames()).get(next.professional_user_id) : null
  const lastDay = summary.last_visit ? todayIn(org.timezone, new Date(summary.last_visit)) : null
  const packages = summary.sales
    ? activePackages(
        summary.sales.map((s) => ({
          id: s.sale_id,
          service: s.service,
          quantity: s.quantity,
          remaining: s.remaining,
          done: s.done,
          scheduled: s.scheduled,
          validUntil: s.valid_until,
        })),
        today,
      )
    : undefined

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
      <ClinicScope orgId={org.id}>
        <PatientRecordView
          orgId={org.id}
          patient={{
            id: patient.id as string,
            name: patient.full_name as string,
            preferredName: patient.preferred_name as string | null,
            phone: patient.phone_e164 as string | null,
            phoneLabel: patient.phone_e164 ? formatPhone(patient.phone_e164 as string) : null,
            since: instant(patient.created_at as string, 'monthYear'),
            status: patient.status as 'active' | 'inactive',
            birthDate: birth ? day(birth) : null,
            age: birth ? ageInYears(birth, today) : null,
            // O documento inteiro nunca vai ao navegador: só a máscara.
            maskedTaxId: taxId ? maskTaxId(taxId, kind) : null,
            updatedAt: patient.updated_at as string,
          }}
          cards={{
            next:
              next === undefined
                ? undefined
                : next
                  ? {
                      when: nextWhen(next.starts_at),
                      detail:
                        next.service && nextProfessional
                          ? t('record.nextWith', {
                              service: next.service,
                              professional: nextProfessional,
                            })
                          : next.service,
                    }
                  : null,
            lastVisit:
              summary.last_visit === undefined
                ? undefined
                : lastDay
                  ? {
                      ago: formatRelative(-daysBetween(lastDay, today), 'day', org.locale),
                      date: day(lastDay),
                    }
                  : null,
            packages: packages && {
              ...packages,
              items: packages.items.map((p) => ({
                ...p,
                validUntil: p.validUntil ? day(p.validUntil) : null,
              })),
            },
            finance:
              summary.finance_open_cents === undefined
                ? undefined
                : {
                    open: money(summary.finance_open_cents),
                    overdueCount: summary.finance_overdue_count ?? 0,
                  },
          }}
          total={total}
          totals={totals}
          counts={counts}
          tabs={allowedTabs}
          tab={tab}
          rows={rows}
          financeRows={financeRows}
          today={today}
          openAppointments={openAppointments}
          order={state.order}
          tabAction={
            tab === 'appointments' ? (
              <RecordQuickActions
                patient={{ id: patient.id as string, name: patient.full_name as string }}
                scheduleOptions={scheduleOptions}
                saleOptions={null}
                scheduleLabel={t('record.newAppointment')}
              />
            ) : tab === 'sales' ? (
              <RecordQuickActions
                patient={{ id: patient.id as string, name: patient.full_name as string }}
                scheduleOptions={null}
                saleOptions={saleOptions}
              />
            ) : null
          }
          notice={notice}
          facts={facts}
          scheduleOptions={scheduleOptions}
          saleOptions={saleOptions}
          opening={{
            appointments: grants.has('agenda.view'),
            bulk:
              grants.has('agenda.change_status') || grants.has('agenda.delete')
                ? {
                    canCancel: grants.has('agenda.change_status'),
                    canDelete: grants.has('agenda.delete'),
                  }
                : null,
            finance: grants.has('finance.view') || grants.has('patients.finance_view'),
            sales:
              tab === 'sales'
                ? {
                    rows: saleRows,
                    timezone: org.timezone,
                    showMoney: grants.has('sales.finance_view'),
                    format: { currency: org.currency, locale: org.locale } as never,
                    canEdit: grants.has('sales.edit'),
                    canCancel: grants.has('sales.cancel'),
                    scheduleOptions,
                  }
                : null,
          }}
          canEdit={grants.has('patients.edit')}
          canArchive={grants.has('patients.edit') && grants.has('patients.archive')}
        />
        {editing ? (
          <PatientEditPanel country={org.country} today={todayIn(org.timezone)} {...editing} />
        ) : null}
      </ClinicScope>
    </main>
  )
}
