import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { AuthCard } from '@/components/auth/AuthCard'
import { AuthLink } from '@/components/auth/AuthLink'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { platformAdminStatus } from '@/lib/admin/guard'
import { logout } from '@/lib/auth/actions'
import { getActiveOrg } from '@/lib/auth/guards'
import { getSessionUser } from '@/lib/supabase/server'

// Usuário logado sem nenhum vínculo ativo.
export default async function NoClinicPage() {
  const user = await getSessionUser()
  if (!user) redirect('/login')
  if (await getActiveOrg()) redirect('/')
  const t = await getTranslations('noClinic')
  const tHeader = await getTranslations('header')
  const isPlatformAdmin = (await platformAdminStatus()) !== 'none'

  return (
    <AuthCard title={t('title')} subtitle={t('description')}>
      <Alert variant="warn" role="note">
        {t('help')}
      </Alert>
      {isPlatformAdmin ? (
        <AuthLink href="/admin" testId="admin-link">
          {t('adminLink')}
        </AuthLink>
      ) : null}
      <form action={logout}>
        <Button type="submit" variant="outline" className="w-full">
          {tHeader('logout')}
        </Button>
      </form>
    </AuthCard>
  )
}
