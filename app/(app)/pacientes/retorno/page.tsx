import { notFound } from 'next/navigation'
import { ReturnView } from '@/components/patients/return/return-view'
import type { ReturnRow } from '@/components/patients/return/return-panel'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { loadScheduleOptions } from '@/lib/agenda/schedule-options'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { todayIn } from '@/lib/dates'
import { waChatLink } from '@/lib/finance/wa-link'
import { logError } from '@/lib/observability/log-error'
import { formatPhone } from '@/lib/patients/phone'
import type { ReturnBucket, ReturnCounts } from '@/lib/patients/return'
import {
  contactLabel,
  endedServiceId,
  parseReturnParams,
  RETURN_PAGE_SIZE,
} from '@/lib/patients/return-queue'
import { loadSaleOptions } from '@/lib/sales/read'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'
import { withMemberNames } from '@/lib/team/member-name'

type ReturnQueueRpcRow = {
  patient_id: string
  full_name: string
  phone_e164: string | null
  last_visit_at: string
  days_since: number
  bucket: ReturnBucket
  has_future_appointment: boolean
  last_professional_id: string | null
  next_contact_on: string | null
  last_contact_at: string | null
  ended_package_service: string | null
  ended_package_last_on: string | null
  total_count: number | string
}

type ReturnCountsRpcRow = ReturnCounts

type DirectoryRow = {
  user_id: string
  display_name: string | null
  collaborator_type: string
  status: string
}

/** Conversa do WhatsApp; nulo quando o telefone não serve. */
function chatHref(phone: string | null): string | null {
  if (!phone) return null
  try {
    return waChatLink(phone)
  } catch {
    return null
  }
}

// Quem precisa de retorno (tarefa 1.13). A clínica é sempre a ativa da sessão, nunca a da URL;
// patients.view é conferida aqui e de novo no banco. A fila vem em páginas de 50; o recorte do
// chip e da busca é feito no banco, e as contagens dos chips vêm da fila inteira.
export default async function ReturnQueuePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('patients.view')) notFound()

  const params = parseReturnParams(await searchParams)

  const db = await createSupabaseServerClient()
  const [queue, queueCounts, directory] = await Promise.all([
    db.rpc('return_queue', {
      p_org: org.id,
      p_professional: params.professional,
      p_limit: RETURN_PAGE_SIZE,
      p_offset: (params.page - 1) * RETURN_PAGE_SIZE,
      p_chip: params.view === 'queue' ? params.chip : null,
      p_query: params.q === '' ? null : params.q,
    }),
    db.rpc('return_queue_counts', {
      p_org: org.id,
      p_professional: params.professional,
    }),
    db.rpc('org_directory', { p_org: org.id }),
  ])
  const failure = queue.error ?? queueCounts.error ?? directory.error
  if (failure) throw new Error(`Retorno: falha ao ler: ${failure.message}`)

  // A equipe é a mesma lista da agenda; com patients.view "só os meus", só o próprio nome.
  const user = await getSessionUser()
  const scope = grants.get('patients.view')?.scope ?? 'team'
  // Colega sem nome (sem "Ver equipe" o banco não manda parte do e-mail): texto de reserva.
  const team = await withMemberNames((directory.data ?? []) as DirectoryRow[])
  const professionals = team
    .filter(
      (member) => member.status === 'active' && member.collaborator_type === 'health_professional',
    )
    .filter((member) => scope === 'team' || member.user_id === user?.id)
    .map((member) => ({ id: member.user_id, name: member.display_name }))

  // Nome de quem fez a última visita (qualquer membro ativo da equipe, como na agenda).
  const memberNames = new Map(
    team
      .filter((member) => member.status === 'active')
      .map((member) => [member.user_id, member.display_name] as const),
  )

  // Quem agenda recebe o painel "Agendar atendimento".
  const scheduleOptions = user ? await loadScheduleOptions(db, org, user.id, grants) : null

  // Quem registra vendas recebe "Vender novo pacote" no painel do paciente.
  const saleOptions = grants.has('sales.create')
    ? await loadSaleOptions(db, org, {
        schedule: grants.has('agenda.create'),
        createPatient: grants.has('patients.create'),
        manageLists: grants.has('clinic_settings.profile_edit'),
      })
    : null

  const now = new Date()
  const queueRows = (queue.data ?? []) as ReturnQueueRpcRow[]
  const total = Number(queueRows[0]?.total_count ?? 0)
  // O serviço de cada pacote terminado, só para quem vai vender (e lê as vendas pela RLS).
  const endedIds = saleOptions
    ? queueRows.filter((r) => r.ended_package_service !== null).map((r) => r.patient_id)
    : []
  const ended = endedIds.length
    ? await db
        .from('sales')
        .select('patient_id, service_id, services(name)')
        .eq('organization_id', org.id)
        .eq('kind', 'package')
        .is('cancelled_at', null)
        .in('patient_id', endedIds)
        .order('sold_on', { ascending: false })
    : null
  // Sem esta leitura a Nova venda só abre sem o serviço escolhido: registra e segue.
  if (ended?.error) {
    logError(new Error(`retorno: vendas do pacote terminado: ${ended.error.message}`), {
      route: 'retorno',
      orgId: org.id,
    })
  }
  const endedSales = (ended?.data ?? []) as unknown as Parameters<typeof endedServiceId>[0]

  const rows: ReturnRow[] = queueRows.map((row) => ({
    id: row.patient_id,
    name: row.full_name,
    phone: row.phone_e164 ? formatPhone(row.phone_e164) : null,
    phoneDigits: row.phone_e164 ? row.phone_e164.replace(/\D/g, '') : null,
    professionalName:
      row.last_professional_id !== null
        ? (memberNames.get(row.last_professional_id) ?? null)
        : null,
    phoneHref: row.phone_e164 ? `tel:${row.phone_e164}` : null,
    whatsappHref: chatHref(row.phone_e164),
    days: row.days_since,
    bucket: row.bucket,
    has_future_appointment: row.has_future_appointment,
    nextContactOn: row.next_contact_on,
    contact: contactLabel(row.last_contact_at, now, org.timezone),
    endedPackageService: row.ended_package_service,
    endedPackageLastOn: row.ended_package_last_on,
    endedPackageServiceId: endedServiceId(endedSales, row.patient_id, row.ended_package_service),
  }))

  const counts: ReturnCounts = ((queueCounts.data ?? []) as ReturnCountsRpcRow[])[0] ?? {
    queue: 0,
    '90_plus': 0,
    '60_90': 0,
    '30_60': 0,
    '0_30': 0,
    inactive: 0,
    ended_package: 0,
  }

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
      <ClinicScope orgId={org.id}>
        <ReturnView
          rows={rows}
          params={params}
          counts={counts}
          total={total}
          professionals={professionals}
          canWrite={grants.has('patients.edit')}
          scheduleOptions={scheduleOptions}
          saleOptions={saleOptions}
          today={todayIn(org.timezone)}
        />
      </ClinicScope>
    </main>
  )
}
