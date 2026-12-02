'use client'

import { useTranslations } from 'next-intl'

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const t = useTranslations('errors')
  return (
    <div role="alert" className="mx-auto max-w-md space-y-3 p-8 text-center">
      <h1 className="text-xl font-semibold">{t('unexpectedTitle')}</h1>
      <p className="text-muted-foreground">{t('unexpectedBody')}</p>
      {error.digest ? (
        <p className="text-sm text-muted-foreground">{t('code', { code: error.digest })}</p>
      ) : null}
      <button type="button" onClick={reset} className="rounded-md border px-4 py-2 text-sm">
        {t('retry')}
      </button>
    </div>
  )
}
