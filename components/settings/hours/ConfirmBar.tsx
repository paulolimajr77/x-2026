'use client'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { confirmBusinessHours } from '@/lib/clinic/hours-actions'

/** Barra fixa "Confirmar horários": some depois da primeira confirmação. */
export function ConfirmBar() {
  const t = useTranslations('hours')
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  return (
    <div
      data-testid="confirm-hours-bar"
      className="sticky bottom-0 -mx-4 mt-6 flex flex-wrap items-center justify-between gap-3 border-t bg-card px-4 py-3 shadow-md"
    >
      <p className="text-sm text-ink">{t('confirm.text')}</p>
      <div className="flex items-center gap-3">
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {t.has(`errors.${error}` as never)
              ? t(`errors.${error}` as never)
              : t('errors.generic')}
          </p>
        ) : null}
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const result = await confirmBusinessHours()
              setError(result.ok ? null : result.error)
            })
          }
          className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
        >
          {pending ? t('confirm.confirming') : t('confirm.button')}
        </button>
      </div>
    </div>
  )
}
