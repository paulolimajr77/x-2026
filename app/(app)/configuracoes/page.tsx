import { getTranslations } from 'next-intl/server'
import { notFound, redirect } from 'next/navigation'
import { ClinicProfileView } from '@/components/settings/clinic-profile/ClinicProfileView'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { menuCan } from '@/lib/import/access'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { emptyClinicProfile, type ClinicProfile } from '@/lib/clinic/profile'
import { visibleSettingsGroups } from '@/lib/settings-nav'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Dados da clínica (doc 12 §34). Confere a clínica ativa e clinic_settings.profile_view no
// servidor; o banco confere de novo (RLS).
export default async function ClinicProfilePage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()

  if (!grants.has('clinic_settings.profile_view')) {
    // Quem não vê esta tela mas vê outra de Configurações vai para a primeira dela.
    const first = visibleSettingsGroups(menuCan(grants))[0]?.items[0]
    if (first) redirect(first.href)
    notFound()
  }

  const db = await createSupabaseServerClient()
  const { data, error } = await db
    .from('clinic_profiles')
    .select('*')
    .eq('organization_id', org.id)
    .maybeSingle()
  if (error) throw new Error(`Dados da clínica: falha ao ler: ${error.message}`)

  const profile = (data as ClinicProfile | null) ?? emptyClinicProfile(org.id)
  const t = await getTranslations('clinicProfile')

  return (
    <ClinicScope orgId={org.id}>
      <SettingsHeader title={t('title')} subtitle={t('subtitle')} />
      <ClinicProfileView
        profile={profile}
        country={org.country}
        clinicName={org.name}
        currency={org.currency}
        canEdit={grants.has('clinic_settings.profile_edit')}
      />
    </ClinicScope>
  )
}
