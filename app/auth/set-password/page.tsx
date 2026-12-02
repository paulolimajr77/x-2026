import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { AuthCard } from '@/components/auth/AuthCard'
import { SetPasswordForm } from '@/components/auth/set-password-form'
import { parseOrgParam } from '@/lib/auth/accept-params'
import { getSessionUser } from '@/lib/supabase/server'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

export default async function SetPasswordPage({ searchParams }: Props) {
  if (!(await getSessionUser())) redirect('/login?error=invite')
  const t = await getTranslations('setPassword')
  return (
    <AuthCard title={t('title')} subtitle={t('description')}>
      <SetPasswordForm org={parseOrgParam((await searchParams).org)} />
    </AuthCard>
  )
}
