import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { AppearanceView } from '@/components/settings/appearance/AppearanceView'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { menuCan } from '@/lib/import/access'
import { APPEARANCE_COLUMNS } from '@/lib/appearance/read'
import { THEME_COOKIE, parseAppearance, personalTheme } from '@/lib/appearance/schema'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { visibleSettingsGroups } from '@/lib/settings-nav'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Aparência da clínica (tarefa 1.24). Só quem pode editar os dados da clínica chega aqui; a ação
// confere de novo e o banco aplica a RLS.
export default async function AppearancePage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()

  if (!grants.has('clinic_settings.profile_edit')) {
    // Quem não vê esta tela mas vê outra de Configurações vai para a primeira dela.
    const first = visibleSettingsGroups(menuCan(grants))[0]?.items[0]
    if (first) redirect(first.href)
    notFound()
  }

  // Aqui a falha aparece (a casca é que cai no padrão): gravar por cima sem ter lido apagaria
  // as escolhas da clínica.
  const db = await createSupabaseServerClient()
  const { data, error } = await db
    .from('clinic_appearance')
    .select(APPEARANCE_COLUMNS)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (error) throw new Error(`Aparência: falha ao ler: ${error.message}`)
  const store = await cookies()

  return (
    <ClinicScope orgId={org.id}>
      <AppearanceView
        saved={parseAppearance(data)}
        personal={personalTheme(store.get(THEME_COOKIE)?.value)}
      />
    </ClinicScope>
  )
}
