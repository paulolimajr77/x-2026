'use client'
import { PlayIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'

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
      className="mb-[18px] flex flex-wrap items-center justify-between gap-3 rounded-xl bg-primary-soft px-4 py-[13px] text-primary-ink"
      data-testid="video-banner"
    >
      <div className="min-w-0">
        <p className="font-bold break-words">{title}</p>
        {description ? <p className="break-words">{description}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <Button asChild>
          <a href={href} target="_blank" rel="noopener noreferrer">
            <PlayIcon aria-hidden="true" />
            {t('videoWatch')}
          </a>
        </Button>
        <Button type="button" variant="outline" onClick={() => setHidden(true)}>
          {t('videoDismiss')}
        </Button>
      </div>
    </aside>
  )
}
