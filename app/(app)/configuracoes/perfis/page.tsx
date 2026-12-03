import { Plus } from 'lucide-react'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { RoleCards } from '@/components/settings/roles/RoleCards'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { TeamTabs, type TeamTab } from '@/components/settings/team/TeamTabs'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { getActiveOrg, getMyPermissions, requirePermission } from '@/lib/auth/guards'
import { isClinicAdmin } from '@/lib/roles/admin'
import type { RoleSummary } from '@/lib/roles/schema'
import { createSupabaseServerClient } from '@/lib/supabase/server'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

// Perfis de acesso (doc 12 §30): a segunda aba de "Equipe e acessos". Confere a clínica ativa e a permissão no servidor; o banco
// confere de novo (role_summaries exige clinic_settings.roles_view na clínica pedida).
export default async function RolesPage({ searchParams }: Props) {
  const org = await getActiveOrg()
  if (!org) notFound()
  await requirePermission('clinic_settings.roles_view')
  const grants = await getMyPermissions()
  const db = await createSupabaseServerClient()
  const { data, error } = await db.rpc('role_summaries', { p_org: org.id })
  if (error) throw new Error(`Perfis: falha ao ler: ${error.message}`)
  const isAdmin = await isClinicAdmin(db, org.id)
  const { done } = await searchParams
  const [t, team] = await Promise.all([getTranslations('roles'), getTranslations('team')])
  const allowedTabs: TeamTab[] = [
    ...(grants.has('clinic_settings.team_view') ? (['team'] as const) : []),
    'roles',
  ]

  return (
    <>
      <SettingsHeader
        title={team('title')}
        subtitle={t('subtitle')}
        actions={
          isAdmin ? (
            <Button asChild>
              <Link href="/configuracoes/perfis/novo" data-testid="roles-new">
                <Plus aria-hidden="true" />
                {t('new')}
              </Link>
            </Button>
          ) : null
        }
      />
      <TeamTabs tab="roles" allowed={allowedTabs}>
        {done === 'saved' || done === 'deleted' ? (
          <Alert variant="ok" role="status" data-testid="roles-message">
            {t(`done.${done}`)}
          </Alert>
        ) : null}
        <RoleCards roles={(data ?? []) as RoleSummary[]} />
      </TeamTabs>
    </>
  )
}
