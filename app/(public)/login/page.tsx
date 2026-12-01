import { getTranslations } from 'next-intl/server'
import { LoginForm } from '@/components/auth/login-form'
import { safeNextPath } from '@/lib/auth/redirect'

type Props = { searchParams: Promise<{ next?: string | string[]; error?: string | string[] }> }

export default async function LoginPage({ searchParams }: Props) {
  const t = await getTranslations('login')
  const params = await searchParams
  const next = safeNextPath(typeof params.next === 'string' ? params.next : undefined)
  const oauthError = params.error === 'oauth'
  const inviteError = params.error === 'invite'
  const googleEnabled = process.env.NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED === 'true'

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4 py-10">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      <LoginForm
        next={next}
        googleEnabled={googleEnabled}
        oauthError={oauthError}
        inviteError={inviteError}
      />
    </main>
  )
}
