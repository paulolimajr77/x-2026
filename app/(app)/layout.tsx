import { getTranslations } from 'next-intl/server'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/layout/AppShell'
import { RootAppearance } from '@/components/layout/RootAppearance'
import type { SidebarItem } from '@/components/layout/Sidebar'
import { ShellClinic } from '@/components/tenancy/ClinicScope'
import { menuCan } from '@/lib/import/access'
import { loadInboxBadge } from '@/lib/inbox/read'
import { loadConnectionHealth } from '@/lib/channels/connection-health'
import { supportContacts } from '@/lib/account/support'
import { loadAppearance } from '@/lib/appearance/read'
import { THEME_COOKIE, rootAppearance } from '@/lib/appearance/schema'
import { getActiveOrg, getMyPermissions, getUserOrgs, hasModule } from '@/lib/auth/guards'
import { displayName } from '@/lib/display-name'
import { NONCE_HEADER } from '@/lib/security/headers'
import { NAV, neededModules, neededPermissions, visibleNav } from '@/lib/nav'
import { isClinicAdmin } from '@/lib/roles/admin'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'
import { loadClinicCity, loadMyProfileName, loadMyRoleName } from '@/lib/tenancy/shell-data'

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

  // As permissões vêm numa consulta só (my_permissions); o menu não pergunta chave por chave.
  const moduleKeys = neededModules(NAV)
  const db = await createSupabaseServerClient()
  const [
    grants,
    moduleResults,
    t,
    roleName,
    profileName,
    city,
    appearance,
    cookieStore,
    h,
    isAdmin,
    unread,
    health,
  ] = await Promise.all([
    getMyPermissions(),
    Promise.all(moduleKeys.map((m) => hasModule(m))),
    getTranslations(),
    // Do próprio vínculo, na clínica ativa conferida no servidor.
    loadMyRoleName(db, org.id, user.id),
    loadMyProfileName(db, org.id, user.id),
    loadClinicCity(db, org.id),
    loadAppearance(db, org.id),
    cookies(),
    headers(),
    isClinicAdmin(db, org.id),
    loadInboxBadge(db, org.id),
    loadConnectionHealth(db, org.id),
  ])
  // Aparência da clínica ativa; o tema que a pessoa escolheu neste navegador vale por cima.
  const look = rootAppearance(appearance, cookieStore.get(THEME_COOKIE)?.value)
  const allowed = new Set(neededPermissions(NAV).filter(menuCan(grants)))
  const enabled = new Set(moduleKeys.filter((_, i) => moduleResults[i]))

  const items: SidebarItem[] = visibleNav(
    NAV,
    (k) => allowed.has(k),
    (m) => m === 'base' || enabled.has(m),
    isAdmin,
  ).map((i) => ({
    key: i.key,
    href: i.href,
    label: t(i.labelKey as Parameters<typeof t>[0]),
    group: i.group ?? 'main',
    badge: i.key === 'conversations' ? unread.unread : undefined,
    waiting: i.key === 'conversations' ? unread.waiting : undefined,
    health: i.key === 'channels' ? health : undefined,
  }))

  return (
    <>
      <RootAppearance {...look} nonce={h.get(NONCE_HEADER) ?? undefined} />
      <AppShell
        items={items}
        org={{ ...org, city }}
        orgs={orgs}
        user={{
          name: profileName ?? displayName(user.user_metadata, user.email),
          roleName,
          support: supportContacts(process.env),
        }}
        theme={look.attributes['data-theme']}
      >
        <ShellClinic orgId={org.id}>{children}</ShellClinic>
      </AppShell>
    </>
  )
}
