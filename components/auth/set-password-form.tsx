'use client'
import { useTranslations } from 'next-intl'
import { useActionState } from 'react'
import { setPasswordAndActivate, type SetPasswordState } from '@/lib/auth/invite'

const INITIAL: SetPasswordState = { error: null }

export function SetPasswordForm({ org }: { org: string | null }) {
  const t = useTranslations('setPassword')
  const [state, action, pending] = useActionState(setPasswordAndActivate, INITIAL)

  return (
    <form action={action} className="mt-6 flex flex-col gap-3">
      {org && <input type="hidden" name="org" value={org} />}
      <label className="flex flex-col gap-1 text-sm">
        {t('password')}
        <input
          type="password"
          name="password"
          required
          minLength={10}
          autoComplete="new-password"
          className="rounded-md border bg-background px-3 py-2"
        />
      </label>
      {state.error ? (
        <p role="alert" className="text-sm text-destructive" data-testid="set-password-error">
          {t(state.error)}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
      >
        {t('submit')}
      </button>
    </form>
  )
}
