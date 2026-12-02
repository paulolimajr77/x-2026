import { getTranslations } from 'next-intl/server'
import { EmailSettingsForm } from '@/components/admin/email-settings-form'
import { PageHeader } from '@/components/layout/PageHeader'
import { requirePlatformAdmin } from '@/lib/admin/guard'
import { createSupabaseServerClient } from '@/lib/supabase/server'

type Row = {
  provider: string
  api_key_last4: string | null
  from_email: string | null
  from_name: string | null
  reply_to: string | null
  updated_at: string | null
}

// A tela só recebe o FINAL da chave: o texto cifrado nunca sai do servidor (nem do banco, pela
// função platform_get_email_settings).
export default async function AdminEmailPage() {
  await requirePlatformAdmin()
  const t = await getTranslations('adminEmail')
  const db = await createSupabaseServerClient()
  const { data, error } = await db.rpc('platform_get_email_settings')
  if (error) {
    if (error.message === 'platform_admin_required') await requirePlatformAdmin()
    throw new Error(`Admin: falha em platform_get_email_settings: ${error.message}`)
  }
  const row = (Array.isArray(data) ? data[0] : null) as Row | null

  return (
    <>
      <PageHeader title={t('title')} subtitle={t('description')} />
      <EmailSettingsForm
        initial={{
          last4: row?.api_key_last4 ?? null,
          fromEmail: row?.from_email ?? '',
          fromName: row?.from_name ?? '',
          replyTo: row?.reply_to ?? '',
        }}
      />
      <p className="mt-6 text-xs text-muted-foreground">{t('envHint')}</p>
    </>
  )
}
