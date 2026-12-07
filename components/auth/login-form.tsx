'use client'

import { useTranslations } from 'next-intl'
import { useActionState, useEffect, useId, useRef } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { loginWithGoogle, loginWithPassword, type LoginState } from '@/lib/auth/actions'
import { AuthLink } from './AuthLink'

const INITIAL: LoginState = { error: null }

export function LoginForm({
  next,
  googleEnabled,
  oauthError,
  inviteError = false,
  expiredError = false,
}: {
  next: string
  googleEnabled: boolean
  oauthError: boolean
  inviteError?: boolean
  expiredError?: boolean
}) {
  const t = useTranslations('login')
  const tErr = useTranslations('errors')
  const id = useId()
  const [state, formAction, pending] = useActionState(loginWithPassword, INITIAL)
  const passwordRef = useRef<HTMLInputElement>(null)
  // Envio recusado: o e-mail fica, a senha é digitada de novo.
  useEffect(() => {
    if (state.error && passwordRef.current) passwordRef.current.value = ''
  }, [state])
  const errorKey =
    state.error ?? (oauthError ? 'oauth' : inviteError ? 'invite' : expiredError ? 'expired' : null)

  return (
    <div className="flex flex-col gap-3">
      <form action={formAction} onSubmit={keepValues(formAction)} className="flex flex-col gap-3.5">
        <input type="hidden" name="next" value={next} />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-email`}>{t('email')}</Label>
          <Input id={`${id}-email`} type="email" name="email" required autoComplete="email" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-password`}>{t('password')}</Label>
          <Input
            ref={passwordRef}
            id={`${id}-password`}
            type="password"
            name="password"
            required
            autoComplete="current-password"
          />
        </div>
        {errorKey ? (
          <Alert variant="danger" data-testid="login-error">
            {tErr(errorKey)}
          </Alert>
        ) : null}
        <Button type="submit" disabled={pending} className="w-full">
          {pending ? t('submitting') : t('submit')}
        </Button>
      </form>
      {googleEnabled ? (
        <form action={loginWithGoogle}>
          <input type="hidden" name="next" value={next} />
          <Button type="submit" variant="outline" className="w-full">
            {t('google')}
          </Button>
        </form>
      ) : null}
      <AuthLink href="/login/recuperar" testId="forgot-link">
        {t('forgot')}
      </AuthLink>
    </div>
  )
}
