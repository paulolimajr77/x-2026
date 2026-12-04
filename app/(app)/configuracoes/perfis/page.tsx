import { Plus } from 'lucide-react'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { RoleCards } from '@/components/settings/roles/RoleCards'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { TeamTabs, type TeamTab } from '@/components/settings/team/TeamTabs'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { isClinicAdmin } from '@/lib/roles/admin'
import type { RoleSummary } from '@/lib/roles/schema'
import { createSupabaseServerClient } from '@/lib/supabase/server'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

// Perfis de acesso (doc 12 §30): a segunda aba de "Equipe e acessos". Só o Administrador(a):
// quem não é vê "sem acesso" (404) e o banco confere de novo (role_summaries e a leitura de
// role_permissions são do Administrador).
export default async function RolesPage({ searchParams }: Props) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  const db = await createSupabaseServerClient()
  if (!(await isClinicAdmin(db, org.id))) notFound()
  const { data, error } = await db.rpc('role_summaries', { p_org: org.id })
  if (error) throw new Error(`Perfis: falha ao ler: ${error.message}`)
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
          <Button asChild>
            <Link href="/configuracoes/perfis/novo" data-testid="roles-new">
              <Plus aria-hidden="true" />
              {t('new')}
            </Link>
          </Button>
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
