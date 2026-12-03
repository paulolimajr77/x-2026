'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useRef } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { changePassword } from '@/lib/account/actions'
import { INITIAL_ACCOUNT_STATE, type AccountFormState } from '@/lib/account/schema'

/**
 * Trocar a senha na própria tela: atual, nova (duas vezes) e, para quem tem segundo fator, o
 * código. Recusa mantém o digitado; sucesso limpa os campos e confirma aqui mesmo.
 */
export function PasswordForm({ userId, needsCode }: { userId: string; needsCode: boolean }) {
  const t = useTranslations('myProfile')
  const id = useId()
  const ref = useRef<HTMLFormElement>(null)
  const [state, action, pending] = useActionState<AccountFormState, FormData>(
    async (previous, data) => {
      const result = await changePassword(userId, previous, data)
      if (result.status === 'saved') ref.current?.reset()
      return result
    },
    INITIAL_ACCOUNT_STATE,
  )
  const text = (code: string) =>
    t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic')

  const field = (name: string, label: string, extra: React.ComponentProps<typeof Input>) => {
    const error = state.fieldErrors[name]
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-${name}`}>{label}</Label>
        <Input
          id={`${id}-${name}`}
          name={name}
          required
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-${name}-error` : undefined}
          {...extra}
        />
        {error ? (
          <p id={`${id}-${name}-error`} role="alert" className="text-xs text-destructive">
            {text(error)}
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <form
      ref={ref}
      action={action}
      onSubmit={keepValues(action)}
      noValidate
      className="flex max-w-sm flex-col gap-3 border-t pt-3"
      data-testid="password-form"
    >
      {field('currentPassword', t('password.current'), {
        type: 'password',
        autoComplete: 'current-password',
      })}
      {field('newPassword', t('password.new'), { type: 'password', autoComplete: 'new-password' })}
      <p className="text-xs text-muted-foreground">{t('password.hint')}</p>
      {field('confirmPassword', t('password.confirm'), {
        type: 'password',
        autoComplete: 'new-password',
      })}
      {needsCode
        ? field('code', t('password.code'), {
            inputMode: 'numeric',
            autoComplete: 'one-time-code',
            maxLength: 6,
          })
        : null}
      {state.status === 'error' && state.error && state.error !== 'invalidValue' ? (
        <Alert variant="danger" role="alert" data-testid="password-error">
          {text(state.error)}
        </Alert>
      ) : null}
      {state.status === 'saved' ? (
        <Alert variant="ok" role="status" data-testid="password-saved">
          {t('password.saved')}
        </Alert>
      ) : null}
      <Button type="submit" disabled={pending} className="self-start max-desk:min-h-11">
        {pending ? t('password.saving') : t('password.submit')}
      </Button>
    </form>
  )
}
