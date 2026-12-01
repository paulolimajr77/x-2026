import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { AppHeader } from '@/components/layout/app-header'
import { AppShell } from '@/components/layout/AppShell'
import type { SidebarItem } from '@/components/layout/Sidebar'
import { checkPermission, getActiveOrg, getUserOrgs, hasModule } from '@/lib/auth/guards'
import { NAV, neededModules, neededPermissions, visibleNav } from '@/lib/nav'
import { getSessionUser } from '@/lib/supabase/server'

// Área logada. O layout não é a barreira de segurança (não roda de novo em toda navegação):
// cada página e ação confere de novo no servidor (getActiveOrg / requirePermission) e o
// banco aplica a RLS. Aqui só se decide o que mostrar, inclusive o menu filtrado por
// permissão e módulo (a decisão de cada um é do banco).
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser()
  if (!user) redirect('/login')
  const org = await getActiveOrg()
  if (!org) redirect('/no-clinic')
  const orgs = await getUserOrgs()

  const permissionKeys = neededPermissions(NAV)
  const moduleKeys = neededModules(NAV)
  const [permissionResults, moduleResults, t] = await Promise.all([
    Promise.all(permissionKeys.map((k) => checkPermission(k))),
    Promise.all(moduleKeys.map((m) => hasModule(m))),
    getTranslations(),
  ])
  const allowed = new Set(permissionKeys.filter((_, i) => permissionResults[i].allowed))
  const enabled = new Set(moduleKeys.filter((_, i) => moduleResults[i]))

  const items: SidebarItem[] = visibleNav(
    NAV,
    (k) => allowed.has(k),
    (m) => m === 'base' || enabled.has(m),
  ).map((i) => ({
    key: i.key,
    href: i.href,
    label: t(i.labelKey as Parameters<typeof t>[0]),
    group: i.group ?? 'main',
  }))

  return (
    <AppShell items={items} clinicName={org.name} header={<AppHeader org={org} orgs={orgs} />}>
      {children}
    </AppShell>
  )
}
