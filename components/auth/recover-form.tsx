'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useId } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { requestPasswordReset } from '@/lib/auth/recover'
import type { RecoverState } from '@/lib/auth/recover-core'
import { AuthLink } from './AuthLink'

const INITIAL: RecoverState = { status: 'idle' }

export function RecoverForm() {
  const t = useTranslations('recover')
  const tErr = useTranslations('admin.errors')
  const id = useId()
  const [state, action, pending] = useActionState(requestPasswordReset, INITIAL)

  return (
    <div className="flex flex-col gap-3">
      {state.status === 'sent' ? (
        <Alert variant="ok" role="status" data-testid="recover-sent">
          {t('sent')}
        </Alert>
      ) : (
        <form action={action} onSubmit={keepValues(action)} className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-email`}>{t('email')}</Label>
            <Input id={`${id}-email`} type="email" name="email" required autoComplete="email" />
          </div>
          {state.status === 'invalid' ? (
            <Alert variant="danger">{tErr('invalidEmail')}</Alert>
          ) : null}
          <Button type="submit" disabled={pending} className="w-full">
            {pending ? t('submitting') : t('submit')}
          </Button>
        </form>
      )}
      <AuthLink href="/login">{t('back')}</AuthLink>
    </div>
  )
}
