import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { SettingsMenu } from '@/components/settings/SettingsNav'
import { AI_MODULES } from '@/lib/ai/currency'
import { menuCan } from '@/lib/import/access'
import { getActiveOrg, getMyPermissions, hasModule } from '@/lib/auth/guards'
import { isClinicAdmin } from '@/lib/roles/admin'
import { settingsMenuGroups } from '@/lib/settings-nav'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Área de Configurações: menu interno filtrado pelas permissões do usuário (uma consulta,
// dividida com o menu principal). Sem nenhuma tela de configuração liberada não há submenu:
// resta só "Meu perfil", aberto pelo menu do usuário. Cada página confere a própria permissão
// no servidor (as outras respondem 404).
export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const [grants, t, db, aiModules] = await Promise.all([
    getMyPermissions(),
    getTranslations('settingsNav'),
    createSupabaseServerClient(),
    Promise.all(AI_MODULES.map((m) => hasModule(m))),
  ])
  // "Perfis de acesso" é só do Administrador(a): o banco decide (is_clinic_admin).
  const groups = settingsMenuGroups(menuCan(grants), await isClinicAdmin(db, org.id), (m) =>
    AI_MODULES.some((key, i) => key === m && aiModules[i]),
  )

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
    <div className="flex flex-1 items-stretch max-desk:flex-col">
      {view.length > 0 ? <SettingsMenu groups={view} title={t('title')} /> : null}
      <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">{children}</main>
    </div>
  )
}
