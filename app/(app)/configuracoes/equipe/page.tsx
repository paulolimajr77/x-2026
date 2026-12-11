import { notFound, redirect } from 'next/navigation'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import type { TeamTab } from '@/components/settings/team/TeamTabs'
import { TeamView } from '@/components/settings/team/TeamView'
import { trimTime } from '@/lib/clinic/hours'
import { loadProfessionalHours } from '@/lib/clinic/professional-hours'
import { menuCan } from '@/lib/import/access'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { isClinicAdmin } from '@/lib/roles/admin'
import { visibleSettingsGroups } from '@/lib/settings-nav'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'
import type { TeamMember, TeamMemberInfo, TeamRole, TeamRow } from '@/lib/team/schema'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

// Equipe e acessos (doc 12 §30 e §52). Duas abas: Equipe (aqui) e Perfis de acesso
// (/configuracoes/perfis; o endereço antigo ?tab=roles leva para lá).
// Confere a clínica ativa e a permissão no servidor; o banco confere de novo (team_list e
// team_usage exigem clinic_settings.team_view na clínica pedida).
export default async function TeamPage({ searchParams }: Props) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  const db = await createSupabaseServerClient()
  // Gerenciar a equipe e ver os perfis de acesso: só o Administrador(a) (o banco decide).
  const isAdmin = await isClinicAdmin(db, org.id)
  const canTeam = grants.has('clinic_settings.team_view')
  const canRoles = isAdmin
  if (!canTeam && !canRoles) {
    const first = visibleSettingsGroups(menuCan(grants), isAdmin)[0]?.items[0]
    if (first) redirect(first.href)
    notFound()
  }
  const sp = await searchParams
  if (canRoles && (sp.tab === 'roles' || !canTeam)) redirect('/configuracoes/perfis')

  const allowedTabs: TeamTab[] = [
    ...(canTeam ? (['team'] as const) : []),
    ...(canRoles ? (['roles'] as const) : []),
  ]

  const [membersRes, infoRes, usageRes, rolesRes, user, professionalHours, clinicHoursRes] =
    await Promise.all([
      db.rpc('team_list', { p_org: org.id }),
      db
        .from('memberships')
        .select('id, council, council_number, specialty, agenda_color')
        .eq('organization_id', org.id),
      db.rpc('team_usage', { p_org: org.id }),
      db
        .from('roles')
        .select('id, name, is_protected, audience')
        .eq('organization_id', org.id)
        .order('name', { ascending: true }),
      getSessionUser(),
      loadProfessionalHours(db, org.id),
      db
        .from('business_hours')
        .select('weekday, is_open, opens_at, closes_at')
        .eq('organization_id', org.id),
    ])
  if (clinicHoursRes.error) {
    throw new Error(`Equipe: falha ao ler o horário da clínica: ${clinicHoursRes.error.message}`)
  }
  const clinicDays = clinicHoursRes.data.map((d) => ({
    weekday: d.weekday,
    is_open: d.is_open,
    opens: trimTime(d.opens_at),
    closes: trimTime(d.closes_at),
  }))
  if (membersRes.error) throw new Error(`Equipe: falha ao ler: ${membersRes.error.message}`)
  if (infoRes.error) throw new Error(`Equipe: falha ao ler vínculos: ${infoRes.error.message}`)
  if (usageRes.error) throw new Error(`Equipe: falha ao ler o plano: ${usageRes.error.message}`)
  if (rolesRes.error) throw new Error(`Equipe: falha ao ler perfis: ${rolesRes.error.message}`)
  const usage = (usageRes.data as { used: number; max: number }[])[0] ?? { used: 0, max: 0 }

  const info = new Map(
    (infoRes.data as (TeamMemberInfo & { id: string })[]).map((row) => [row.id, row]),
  )
  const members = ((membersRes.data ?? []) as TeamMember[]).map((m): TeamRow => ({
    council: null,
    council_number: null,
    specialty: null,
    agenda_color: 'petrol',
    ...info.get(m.membership_id),
    ...m,
  }))

  const roles = (
    (rolesRes.data ?? []) as (Omit<TeamRole, 'isProtected'> & { is_protected: boolean })[]
  ).map(({ is_protected, ...role }) => ({ ...role, isProtected: is_protected }))

  return (
    <ClinicScope orgId={org.id}>
      <TeamView
        members={members}
        usage={usage}
        roles={roles}
        currentUserId={user?.id ?? ''}
        canManage={isAdmin}
        allowedTabs={allowedTabs}
        professionalHours={professionalHours}
        clinicDays={clinicDays}
        canEditHours={grants.has('clinic_settings.professional_hours_edit')}
      />
    </ClinicScope>
  )
}
