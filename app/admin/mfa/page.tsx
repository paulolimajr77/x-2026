import { getTranslations } from 'next-intl/server'
import { notFound, redirect } from 'next/navigation'
import { MfaForm } from '@/components/admin/mfa-form'
import { AuthCard } from '@/components/auth/AuthCard'
import { platformAdminStatus } from '@/lib/admin/guard'
import { getSessionUser } from '@/lib/supabase/server'

// Cadastro e verificação do segundo fator (TOTP) do administrador da plataforma.
export default async function AdminMfaPage() {
  if (!(await getSessionUser())) redirect('/login?next=/admin/mfa')
  const status = await platformAdminStatus()
  if (status === 'none') notFound()
  if (status === 'ok') redirect('/admin')
  const t = await getTranslations('admin.mfa')
  return (
    <AuthCard title={t('title')}>
      <MfaForm />
    </AuthCard>
  )
}
