import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { SetPasswordForm } from '@/components/auth/set-password-form'
import { parseOrgParam } from '@/lib/auth/accept-params'
import { getSessionUser } from '@/lib/supabase/server'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

export default async function SetPasswordPage({ searchParams }: Props) {
  if (!(await getSessionUser())) redirect('/login?error=invite')
  const t = await getTranslations('setPassword')
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{t('description')}</p>
      <SetPasswordForm org={parseOrgParam((await searchParams).org)} />
    </main>
  )
}
