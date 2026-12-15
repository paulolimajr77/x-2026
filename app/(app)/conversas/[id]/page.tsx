import { notFound } from 'next/navigation'
import { z } from 'zod'
import { ConversationView } from '@/components/inbox/ConversationView'
import { PatientSideCard, type RegisterData } from '@/components/inbox/PatientSideCard'
import { getActiveOrg, getMyPermissions, hasModule } from '@/lib/auth/guards'
import { todayIn } from '@/lib/dates'
import { loadAssignees, loadConversation, loadSide, loadThread } from '@/lib/inbox/read'
import { sortChannels, type Insurance, type LeadChannel } from '@/lib/patients/schema'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'

// Uma conversa. A clínica é a ativa da sessão; conversa de outra clínica não existe aqui.
export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('ai_channels.conversations_view')) notFound()
  const id = z.guid().safeParse((await params).id)
  if (!id.success) notFound()

  const db = await createSupabaseServerClient()
  const row = await loadConversation(db, org.id, id.data)
  if (!row) notFound()
  const canReply = grants.has('ai_channels.conversations_reply')
  const seesPatients = grants.has('patients.view')
  const [messages, side, register, ai, user, assignees] = await Promise.all([
    loadThread(db, org.id, row.id),
    loadSide(db, org.id, org.timezone, row.id, row.subject_patient_id, grants.has('agenda.view')),
    seesPatients && !row.has_patient && grants.has('patients.create') ? loadRegister() : null,
    hasModule('ai_agent'),
    getSessionUser(),
    canReply ? loadAssignees(db, org.id) : [],
  ])
  if (!user) notFound()

  async function loadRegister(): Promise<RegisterData> {
    const [channels, insurances] = await Promise.all([
      db
        .from('lead_channels')
        .select('id, default_key, name, archived_at')
        .eq('organization_id', org!.id)
        .order('name'),
      db.from('insurances').select('id, name, active').eq('organization_id', org!.id).order('name'),
    ])
    const failure = channels.error ?? insurances.error
    if (failure) throw new Error(`Conversas: falha ao ler o cadastro: ${failure.message}`)
    return {
      country: org!.country,
      today: todayIn(org!.timezone),
      channels: sortChannels((channels.data ?? []) as LeadChannel[]),
      insurances: (insurances.data ?? []) as Insurance[],
      canManageLists: grants.has('clinic_settings.profile_edit'),
    }
  }

  return (
    <ConversationView
      key={row.id}
      row={row}
      messages={messages}
      timezone={org.timezone}
      canReply={canReply}
      ai={ai}
      me={user.id}
      assignees={assignees}
      side={
        <PatientSideCard
          key={row.id}
          row={row}
          side={side}
          timezone={org.timezone}
          canReply={canReply}
          canLink={canReply && seesPatients && grants.has('patients.edit')}
          register={register}
        />
      }
    />
  )
}
