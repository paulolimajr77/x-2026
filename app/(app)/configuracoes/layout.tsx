import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { PageHeader } from '@/components/layout/PageHeader'
import { SettingsNav } from '@/components/settings/SettingsNav'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { visibleSettingsGroups } from '@/lib/settings-nav'

// Área de Configurações: menu interno filtrado pelas permissões do usuário (uma consulta,
// dividida com o menu principal). Sem nenhuma tela de configuração liberada: a área some
// (404). Cada página confere a sua própria permissão de novo.
export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const [grants, t] = await Promise.all([getMyPermissions(), getTranslations('settingsNav')])
  const groups = visibleSettingsGroups((key) => grants.has(key))
  if (groups.length === 0) notFound()

  const view = groups.map((g) => ({
    group: g.group,
    title: t(`groups.${g.group}`),
    items: g.items.map((i) => ({
      key: i.key,
      href: i.href,
      label: t(i.key as Parameters<typeof t>[0]),
    })),
  }))

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <PageHeader title={t('title')} />
      <div className="flex flex-col gap-6 md:flex-row">
        <div className="md:w-56 md:shrink-0">
          <SettingsNav groups={view} label={t('menuLabel')} />
        </div>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </main>
  )
}
