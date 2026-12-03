import { notFound, redirect } from 'next/navigation'
import { MyProfileView } from '@/components/account/MyProfileView'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import type { AgendaView, UserProfile } from '@/lib/account/schema'
import { describeUserAgent } from '@/lib/account/user-agent'
import type { AgendaColorKey } from '@/lib/agenda/colors'
import { getActiveOrg } from '@/lib/auth/guards'
import { displayName } from '@/lib/display-name'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'
import { loadMyRoleName } from '@/lib/tenancy/shell-data'

const PROFILE_COLUMNS =
  'full_name, preferred_name, phone_e164, birth_date, tax_id, emergency_name, emergency_phone_e164, postal_code, state, city, district, street, street_number, complement'

type Membership = {
  job_title: string | null
  council: string | null
  council_number: string | null
  specialty: string | null
  agenda_color: AgendaColorKey
  agenda_default_view: AgendaView
}
type DirectoryRow = { user_id: string; agenda_color: AgendaColorKey; status: string }
type SessionRow = {
  id: string
  updated_at: string
  user_agent: string | null
  is_current: boolean
}

// Meu perfil (doc 12 §44). Vale para todo membro ativo, sem permissão de Configurações. Os
// dados são os da pessoa da sessão, e o vínculo é o dela NA clínica ativa (filtros por clínica
// e por pessoa são obrigatórios: a RLS também mostra os colegas).
export default async function MyProfilePage() {
  const user = await getSessionUser()
  if (!user) redirect('/login')
  const org = await getActiveOrg()
  if (!org) notFound()

  const db = await createSupabaseServerClient()
  const [profileRes, membershipRes, directoryRes, sessionsRes, roleName] = await Promise.all([
    db.from('user_profiles').select(PROFILE_COLUMNS).eq('user_id', user.id).maybeSingle(),
    db
      .from('memberships')
      .select('job_title, council, council_number, specialty, agenda_color, agenda_default_view')
      .eq('organization_id', org.id)
      .eq('user_id', user.id)
      .eq('status', 'active')
      .maybeSingle(),
    db.rpc('org_directory', { p_org: org.id }),
    db.rpc('my_sessions'),
    loadMyRoleName(db, org.id, user.id),
  ])
  // Sessão que já não vale não lista sessões (o banco recusa); o resto da tela segue.
  const noSessions = sessionsRes.error?.message === 'session_not_active'
  // Aqui a falha aparece: salvar por cima sem ter lido apagaria os dados da pessoa.
  for (const [what, { error }] of Object.entries({
    perfil: profileRes,
    vínculo: membershipRes,
    diretório: directoryRes,
    sessões: noSessions ? { error: null } : sessionsRes,
  })) {
    if (error) throw new Error(`Meu perfil: falha ao ler (${what}): ${error.message}`)
  }
  const membership = membershipRes.data as Membership | null
  if (!membership) notFound()
  const profile = profileRes.data as UserProfile | null
  const fallbackName = displayName(user.user_metadata, user.email)
  const providers = new Set((user.identities ?? []).map((i) => i.provider))
  const when = new Intl.DateTimeFormat(org.locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: org.timezone,
  })

  return (
    <ClinicScope orgId={org.id}>
      <MyProfileView
        // Outra pessoa no mesmo navegador: a tela recomeça com os dados dela.
        key={user.id}
        userId={user.id}
        needsCode={(user.factors ?? []).some(
          (f) => f.factor_type === 'totp' && f.status === 'verified',
        )}
        country={org.country}
        email={user.email ?? ''}
        displayName={profile?.preferred_name || profile?.full_name || fallbackName}
        fallbackName={fallbackName}
        roleName={roleName}
        profile={profile}
        membership={{
          jobTitle: membership.job_title,
          council: membership.council,
          councilNumber: membership.council_number,
          specialty: membership.specialty,
          agendaColor: membership.agenda_color,
          agendaView: membership.agenda_default_view,
        }}
        usedByOthers={(directoryRes.data as DirectoryRow[])
          .filter((row) => row.user_id !== user.id && row.status !== 'inactive')
          .map((row) => row.agenda_color)}
        hasPassword={providers.has('email')}
        hasGoogle={providers.has('google')}
        sessions={((sessionsRes.data ?? []) as SessionRow[]).map((s) => ({
          id: s.id,
          ...describeUserAgent(s.user_agent ?? ''),
          lastUsed: when.format(new Date(s.updated_at)),
          current: s.is_current,
        }))}
      />
    </ClinicScope>
  )
}
