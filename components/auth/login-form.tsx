'use client'

import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useActionState } from 'react'
import { loginWithGoogle, loginWithPassword, type LoginState } from '@/lib/auth/actions'

const INITIAL: LoginState = { error: null }

export function LoginForm({
  next,
  googleEnabled,
  oauthError,
  inviteError = false,
}: {
  next: string
  googleEnabled: boolean
  oauthError: boolean
  inviteError?: boolean
}) {
  const t = useTranslations('login')
  const tErr = useTranslations('errors')
  const [state, formAction, pending] = useActionState(loginWithPassword, INITIAL)
  const errorKey = state.error ?? (oauthError ? 'oauth' : inviteError ? 'invite' : null)

  return (
    <div className="mt-6 flex flex-col gap-4">
      <form action={formAction} className="flex flex-col gap-3">
        <input type="hidden" name="next" value={next} />
        <label className="flex flex-col gap-1 text-sm">
          {t('email')}
          <input
            type="email"
            name="email"
            required
            autoComplete="email"
            className="rounded-md border bg-background px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t('password')}
          <input
            type="password"
            name="password"
            required
            autoComplete="current-password"
            className="rounded-md border bg-background px-3 py-2"
          />
        </label>
        {errorKey ? (
          <p role="alert" data-testid="login-error" className="text-sm text-destructive">
            {tErr(errorKey)}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
        >
          {pending ? t('submitting') : t('submit')}
        </button>
      </form>
      <p className="text-center text-sm">
        <Link
          href="/login/recuperar"
          className="text-brand hover:underline"
          data-testid="forgot-link"
        >
          {t('forgot')}
        </Link>
      </p>
      {googleEnabled ? (
        <>
          <p className="text-center text-xs text-muted-foreground">{t('or')}</p>
          <form action={loginWithGoogle}>
            <input type="hidden" name="next" value={next} />
            <button type="submit" className="w-full rounded-md border px-3 py-2 text-sm">
              {t('google')}
            </button>
          </form>
        </>
      ) : null}
    </div>
  )
}
