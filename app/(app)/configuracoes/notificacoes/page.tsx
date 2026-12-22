import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { NotificationSettingsView } from '@/components/settings/notifications/NotificationSettingsView'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { parseLockScreen } from '@/lib/notifications/lock-screen'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'

// Definições › Notificações (2.4n PR B). "Neste aparelho" é de quem vê conversas; "Da clínica" é de
// quem edita as configurações da clínica. A rota de som, a ação e o banco conferem de novo.
export default async function NotificationSettingsPage() {
  const org = await getActiveOrg()
  const user = await getSessionUser()
  if (!org || !user) notFound()
  const grants = await getMyPermissions()
  const canDevice = grants.has('ai_channels.conversations_view')
  const canClinic = grants.has('clinic_settings.hours_edit')
  if (!canDevice && !canClinic) notFound()

  const db = await createSupabaseServerClient()
  const { data, error } = await db
    .from('org_settings')
    .select('notice_lock_screen, notice_channel_color, notice_sound_path')
    .eq('organization_id', org.id)
    .maybeSingle()
  if (error) throw new Error(`Notificações: falha ao ler: ${error.message}`)
  const t = await getTranslations('noticeSettings')

  return (
    <ClinicScope orgId={org.id}>
      <SettingsHeader title={t('title')} subtitle={t('subtitle')} group="account" />
      <NotificationSettingsView
        userId={user.id}
        canDevice={canDevice}
        canClinic={canClinic}
        options={{
          // Sem linha gravada: o padrão de fábrica das colunas.
          lockScreen: parseLockScreen(data?.notice_lock_screen),
          channelColor: data?.notice_channel_color ?? true,
          // Só o identificador do arquivo (muda a cada troca); o caminho no Storage fica no servidor.
          soundId: data?.notice_sound_path?.split('/')[1]?.split('.')[0] ?? null,
        }}
      />
    </ClinicScope>
  )
}
