import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { ServiceSettingsCard } from '@/components/settings/service/ServiceSettingsCard'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { PageHeader } from '@/components/layout/PageHeader'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Definições › Atendimento (2.4c): assinatura dos atendentes e espera do canal fora do ar.
export default async function ServiceSettingsPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  if (!(await getMyPermissions()).has('clinic_settings.hours_edit')) notFound()

  const db = await createSupabaseServerClient()
  const { data, error } = await db
    .from('org_settings')
    .select('sign_team_messages, team_send_wait_minutes')
    .eq('organization_id', org.id)
    .maybeSingle()
  if (error) throw new Error(`Atendimento: falha ao ler: ${error.message}`)
  const t = await getTranslations('serviceSettings')

  return (
    <ClinicScope orgId={org.id}>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <ServiceSettingsCard
        // Sem linha gravada: o padrão de fábrica das colunas.
        sign={data?.sign_team_messages ?? false}
        waitMinutes={data?.team_send_wait_minutes ?? 30}
      />
    </ClinicScope>
  )
}
