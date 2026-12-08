// Impressão de uma aba da ficha (tarefa 1.29): atendimentos, extrato financeiro ou relatório de
// vendas. Mesmas regras das abas (RLS e funções do banco); a impressão é registrada antes de
// mostrar (public.record_print, que recusa sem a permissão da aba).
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { PrintLayout, PrintTable } from '@/components/print/print-layout'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { formatMoney } from '@/lib/money'
import { readPrintClinic } from '@/lib/print/clinic'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { withMemberNames } from '@/lib/team/member-name'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const KINDS = {
  appointments: 'patient.appointments',
  finance: 'patient.finance',
  sales: 'patient.sales',
} as const
const LIMIT = 1000

type Named = { name: string } | null

export default async function PrintPatientTab({
  params,
}: {
  params: Promise<{ id: string; tipo: string }>
}) {
  const { id, tipo } = await params
  if (!UUID_RE.test(id) || !(tipo in KINDS)) notFound()
  const kind = tipo as keyof typeof KINDS
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('patients.view')) notFound()
  // As mesmas permissões da aba (o banco confere de novo em record_print).
  const tabAllowed =
    kind === 'appointments'
      ? grants.has('agenda.view') && grants.has('patients.appointments_view')
      : kind === 'finance'
        ? grants.has('patients.finance_view')
        : grants.has('sales.view')
  if (!tabAllowed) notFound()
  const db = await createSupabaseServerClient()
  if (!db) notFound()

  const patient = await db
    .from('patients')
    .select('id, full_name')
    .eq('id', id)
    .eq('organization_id', org.id)
    .is('archived_at', null)
    .maybeSingle()
  if (patient.error || !patient.data) notFound()

  // Registrada antes de mostrar; sem a permissão da aba, não imprime.
  const logged = await db.rpc('record_print', { p_org: org.id, p_what: KINDS[kind], p_id: id })
  if (logged.error) notFound()

  const t = await getTranslations('patients')
  const ta = await getTranslations('agenda')
  const dateTime = new Intl.DateTimeFormat(org.locale, {
    timeZone: org.timezone,
    dateStyle: 'short',
    timeStyle: 'short',
  })
  const dayFormat = new Intl.DateTimeFormat(org.locale, { timeZone: 'UTC', dateStyle: 'short' })
  const day = (value: string) => dayFormat.format(new Date(`${value}T00:00:00Z`))
  const money = (cents: number) => formatMoney(cents, org.currency, org.locale)
  const fail = (message: string) => {
    throw new Error(`Impressão da ficha: ${message}`)
  }

  let heads: string[] = []
  let rows: string[][] = []
  if (kind === 'appointments') {
    const [list, directory] = await Promise.all([
      db
        .from('appointments')
        .select('starts_at, status, professional_user_id, service:services(name), room:rooms(name)')
        .eq('organization_id', org.id)
        .eq('patient_id', id)
        .order('starts_at', { ascending: false })
        .limit(LIMIT),
      db.rpc('org_directory', { p_org: org.id }),
    ])
    if (list.error) fail(list.error.message)
    const names = new Map(
      (
        await withMemberNames(
          (directory.data ?? []) as { user_id: string; display_name: string | null }[],
        )
      ).map((m) => [m.user_id, m.display_name]),
    )
    heads = ['colDate', 'colProfessional', 'colService', 'colRoom', 'colStatus'].map((k) =>
      t(`record.${k}` as never),
    )
    rows = (list.data ?? []).map((a) => [
      dateTime.format(new Date(a.starts_at as string)),
      names.get(a.professional_user_id as string) ?? '—',
      (a.service as unknown as Named)?.name ?? '—',
      (a.room as unknown as Named)?.name ?? '—',
      ta(`status.${a.status}` as never),
    ])
  } else if (kind === 'finance') {
    const list = await db
      .from('finance_entries')
      .select('description, amount_cents, due_date, status')
      .eq('organization_id', org.id)
      .eq('patient_id', id)
      .eq('kind', 'income')
      .order('due_date', { ascending: false })
      .limit(LIMIT)
    if (list.error) fail(list.error.message)
    heads = ['colDue', 'colValue', 'colDescription', 'colStatus'].map((k) =>
      t(`record.${k}` as never),
    )
    rows = (list.data ?? []).map((f) => [
      day(f.due_date as string),
      money(Number(f.amount_cents)),
      f.description as string,
      t(`record.status_${f.status}` as never),
    ])
  } else {
    const list = await db.rpc('patient_sales', { p_org: org.id, p_patient_id: id })
    if (list.error) fail(list.error.message)
    heads = ['colSold', 'colService', 'colOwner', 'colValue', 'colStatus'].map((k) =>
      t(`record.${k}` as never),
    )
    rows = (
      (list.data ?? []) as {
        sold_on: string
        service_name: string
        owner_name: string | null
        total_cents: number | null
        status: string
      }[]
    ).map((s) => [
      day(s.sold_on),
      s.service_name,
      s.owner_name ?? '—',
      s.total_cents === null ? '—' : money(Number(s.total_cents)),
      t(`record.status_sale_${s.status}` as never),
    ])
  }

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4 print:p-0">
      <PrintLayout
        clinic={await readPrintClinic(db, org)}
        title={t(`record.print_${kind}` as never)}
        subtitle={patient.data.full_name as string}
        printLabel={t('record.printNow')}
        printedAt={t('record.printedAt', { when: dateTime.format(new Date()) })}
      >
        {rows.length === 0 ? (
          <p className="text-sm">{t('record.empty')}</p>
        ) : (
          <PrintTable heads={heads} rows={rows} />
        )}
      </PrintLayout>
    </main>
  )
}
