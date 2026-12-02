import { getTranslations } from 'next-intl/server'
import { notFound, redirect } from 'next/navigation'
import { AdminLocale } from '@/components/admin/AdminLocale'
import { MfaForm } from '@/components/admin/mfa-form'
import { AuthCard } from '@/components/auth/AuthCard'
import { platformAdminStatus } from '@/lib/admin/guard'
import { ADMIN_LOCALE } from '@/lib/admin/locale'
import { getSessionUser } from '@/lib/supabase/server'

// Cadastro e verificação do segundo fator (TOTP) do administrador da plataforma.
export default async function AdminMfaPage() {
  if (!(await getSessionUser())) redirect('/login?next=/admin/mfa')
  const status = await platformAdminStatus()
  if (status === 'none') notFound()
  if (status === 'ok') redirect('/admin')
  const t = await getTranslations({ locale: ADMIN_LOCALE, namespace: 'admin.mfa' })
  return (
    <AdminLocale>
      <AuthCard title={t('title')}>
        <MfaForm />
      </AuthCard>
    </AdminLocale>
  )
}
