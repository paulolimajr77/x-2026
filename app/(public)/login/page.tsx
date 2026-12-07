import { getTranslations } from 'next-intl/server'
import { AuthCard } from '@/components/auth/AuthCard'
import { LoginForm } from '@/components/auth/login-form'
import { safeNextPath } from '@/lib/auth/redirect'

type Props = { searchParams: Promise<{ next?: string | string[]; error?: string | string[] }> }

export default async function LoginPage({ searchParams }: Props) {
  const t = await getTranslations('login')
  const params = await searchParams
  const next = safeNextPath(typeof params.next === 'string' ? params.next : undefined)
  const oauthError = params.error === 'oauth'
  const inviteError = params.error === 'invite'
  const expiredError = params.error === 'expired'
  const googleEnabled = process.env.NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED === 'true'

  return (
    <AuthCard title={t('title')} subtitle={t('subtitle')}>
      <LoginForm
        next={next}
        googleEnabled={googleEnabled}
        oauthError={oauthError}
        inviteError={inviteError}
        expiredError={expiredError}
      />
    </AuthCard>
  )
}
