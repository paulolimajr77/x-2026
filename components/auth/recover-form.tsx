'use client'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useActionState } from 'react'
import { requestPasswordReset } from '@/lib/auth/recover'
import type { RecoverState } from '@/lib/auth/recover-core'

const INITIAL: RecoverState = { status: 'idle' }

export function RecoverForm() {
  const t = useTranslations('recover')
  const tErr = useTranslations('admin.errors')
  const [state, action, pending] = useActionState(requestPasswordReset, INITIAL)

  return (
    <div className="mt-6 flex flex-col gap-4">
      {state.status === 'sent' ? (
        <p role="status" data-testid="recover-sent" className="text-sm">
          {t('sent')}
        </p>
      ) : (
        <form action={action} className="flex flex-col gap-3">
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
          {state.status === 'invalid' ? (
            <p role="alert" className="text-sm text-destructive">
              {tErr('invalidEmail')}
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
      )}
      <p className="text-center text-sm">
        <Link href="/login" className="text-brand hover:underline">
          {t('back')}
        </Link>
      </p>
    </div>
  )
}
