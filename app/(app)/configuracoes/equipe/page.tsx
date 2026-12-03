import { notFound, redirect } from 'next/navigation'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import type { TeamTab } from '@/components/settings/team/TeamTabs'
import { TeamView } from '@/components/settings/team/TeamView'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { visibleSettingsGroups } from '@/lib/settings-nav'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'
import type { TeamMember, TeamRole } from '@/lib/team/schema'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

// Equipe e acessos (doc 12 §30 e §52). Duas abas: Equipe (aqui) e Perfis de acesso
// (/configuracoes/perfis; o endereço antigo ?tab=roles leva para lá).
// Confere a clínica ativa e a permissão no servidor; o banco confere de novo (team_list e
// team_usage exigem clinic_settings.team_view na clínica pedida).
export default async function TeamPage({ searchParams }: Props) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  const canTeam = grants.has('clinic_settings.team_view')
  const canRoles = grants.has('clinic_settings.roles_view')
  if (!canTeam && !canRoles) {
    const first = visibleSettingsGroups((key) => grants.has(key))[0]?.items[0]
    if (first) redirect(first.href)
    notFound()
  }
  const sp = await searchParams
  if (canRoles && (sp.tab === 'roles' || !canTeam)) redirect('/configuracoes/perfis')

  const allowedTabs: TeamTab[] = [
    ...(canTeam ? (['team'] as const) : []),
    ...(canRoles ? (['roles'] as const) : []),
  ]

  const db = await createSupabaseServerClient()
  const [membersRes, usageRes, rolesRes, user] = await Promise.all([
    db.rpc('team_list', { p_org: org.id }),
    db.rpc('team_usage', { p_org: org.id }),
    db
      .from('roles')
      .select('id, name, is_protected')
      .eq('organization_id', org.id)
      .order('name', { ascending: true }),
    getSessionUser(),
  ])
  if (membersRes.error) throw new Error(`Equipe: falha ao ler: ${membersRes.error.message}`)
  if (usageRes.error) throw new Error(`Equipe: falha ao ler o plano: ${usageRes.error.message}`)
  if (rolesRes.error) throw new Error(`Equipe: falha ao ler perfis: ${rolesRes.error.message}`)
  const usage = (usageRes.data as { used: number; max: number }[])[0] ?? { used: 0, max: 0 }

  return (
    <ClinicScope orgId={org.id}>
      <TeamView
        members={(membersRes.data ?? []) as TeamMember[]}
        usage={usage}
        roles={(rolesRes.data ?? []) as TeamRole[]}
        currentUserId={user?.id ?? ''}
        canManage={grants.has('clinic_settings.team_manage')}
        allowedTabs={allowedTabs}
      />
    </ClinicScope>
  )
}
