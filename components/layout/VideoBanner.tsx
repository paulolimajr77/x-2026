'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'

/** Faixa com vídeo de ajuda da tela. Pode ser dispensada (só nesta visita). */
export function VideoBanner({
  title,
  description,
  href,
}: {
  title: string
  description?: string
  href: string
}) {
  const t = useTranslations('shell')
  const [hidden, setHidden] = useState(false)
  if (hidden) return null

  return (
    <aside
      className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-accent px-4 py-3"
      data-testid="video-banner"
    >
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink">{title}</p>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      <div className="flex items-center gap-2">
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-md bg-brand px-3 py-1 text-sm text-primary-foreground"
        >
          {t('videoWatch')}
        </a>
        <button
          type="button"
          onClick={() => setHidden(true)}
          className="rounded-md border px-3 py-1 text-sm"
        >
          {t('videoDismiss')}
        </button>
      </div>
    </aside>
  )
}
