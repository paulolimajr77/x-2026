import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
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
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4 py-10">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p className="text-sm text-muted-foreground">{t('description')}</p>
      {isPlatformAdmin ? (
        <Link href="/admin" className="text-sm text-brand hover:underline" data-testid="admin-link">
          {t('adminLink')}
        </Link>
      ) : null}
      <form action={logout}>
        <button type="submit" className="rounded-md border px-3 py-2 text-sm">
          {tHeader('logout')}
        </button>
      </form>
    </main>
  )
}
