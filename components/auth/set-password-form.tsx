'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useId } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { setPasswordAndActivate, type SetPasswordState } from '@/lib/auth/invite'

const INITIAL: SetPasswordState = { error: null }

export function SetPasswordForm({ org }: { org: string | null }) {
  const t = useTranslations('setPassword')
  const id = useId()
  const [state, action, pending] = useActionState(setPasswordAndActivate, INITIAL)

  return (
    <form action={action} className="flex flex-col gap-3.5">
      {org && <input type="hidden" name="org" value={org} />}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-password`}>{t('password')}</Label>
        <Input
          id={`${id}-password`}
          type="password"
          name="password"
          required
          minLength={10}
          autoComplete="new-password"
        />
      </div>
      {state.error ? (
        <Alert variant="danger" data-testid="set-password-error">
          {t(state.error)}
        </Alert>
      ) : null}
      <Button type="submit" disabled={pending} className="w-full">
        {t('submit')}
      </Button>
    </form>
  )
}
