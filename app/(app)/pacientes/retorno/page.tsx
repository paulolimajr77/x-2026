import { notFound } from 'next/navigation'
import { ReturnView } from '@/components/patients/return/return-view'
import type { ReturnRow } from '@/components/patients/return/return-panel'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { loadScheduleOptions } from '@/lib/agenda/schedule-options'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { todayIn } from '@/lib/dates'
import { waChatLink } from '@/lib/finance/wa-link'
import { formatPhone } from '@/lib/patients/phone'
import { returnCounts, type ReturnBucket } from '@/lib/patients/return'
import { contactLabel, parseReturnParams } from '@/lib/patients/return-queue'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'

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
}

type DirectoryRow = {
  user_id: string
  display_name: string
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
// patients.view é conferida aqui e de novo no banco. A fila vem inteira (todas as faixas): quem
// recorta a faixa é a tela, para os chips contarem.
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
  const [queue, directory] = await Promise.all([
    db.rpc('return_queue', { p_org: org.id, p_professional: params.professional }),
    db.rpc('org_directory', { p_org: org.id }),
  ])
  const failure = queue.error ?? directory.error
  if (failure) throw new Error(`Retorno: falha ao ler: ${failure.message}`)

  // A equipe é a mesma lista da agenda; com patients.view "só os meus", só o próprio nome.
  const user = await getSessionUser()
  const scope = grants.get('patients.view')?.scope ?? 'team'
  const professionals = ((directory.data ?? []) as DirectoryRow[])
    .filter(
      (member) => member.status === 'active' && member.collaborator_type === 'health_professional',
    )
    .filter((member) => scope === 'team' || member.user_id === user?.id)
    .map((member) => ({ id: member.user_id, name: member.display_name }))

  // Nome de quem fez a última visita (qualquer membro ativo da equipe, como na agenda).
  const memberNames = new Map(
    ((directory.data ?? []) as DirectoryRow[])
      .filter((member) => member.status === 'active')
      .map((member) => [member.user_id, member.display_name] as const),
  )

  // Quem agenda recebe o painel "Agendar atendimento".
  const scheduleOptions = user ? await loadScheduleOptions(db, org, user.id, grants) : null

  const now = new Date()
  const rows: ReturnRow[] = ((queue.data ?? []) as ReturnQueueRpcRow[]).map((row) => ({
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
  }))

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
      <ClinicScope orgId={org.id}>
        <ReturnView
          rows={rows}
          params={params}
          counts={returnCounts(rows.map((row) => row.bucket))}
          professionals={professionals}
          canWrite={grants.has('patients.edit')}
          scheduleOptions={scheduleOptions}
          today={todayIn(org.timezone)}
        />
      </ClinicScope>
    </main>
  )
}
