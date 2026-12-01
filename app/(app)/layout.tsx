import { redirect } from 'next/navigation'
import { AppHeader } from '@/components/layout/app-header'
import { getActiveOrg, getUserOrgs } from '@/lib/auth/guards'
import { getSessionUser } from '@/lib/supabase/server'

// Área logada. O layout não é a barreira de segurança (não roda de novo em toda navegação):
// cada página e ação confere de novo no servidor (getActiveOrg / requirePermission) e o
// banco aplica a RLS. Aqui só se decide o que mostrar.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser()
  if (!user) redirect('/login')
  const org = await getActiveOrg()
  if (!org) redirect('/no-clinic')
  const orgs = await getUserOrgs()

  return (
    <>
      <AppHeader org={org} orgs={orgs} />
      {children}
    </>
  )
}
