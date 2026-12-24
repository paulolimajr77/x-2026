'use client'
import { Download, FileText, ImageOff } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import type { ThreadMessage } from '@/lib/inbox/types'
import { mediaDownloadSrc, mediaSrc, type MediaState } from './media-utils'

const link =
  'inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline'

/** O que a bolha mostra no lugar do arquivo: o leitor do tipo ou o motivo de não haver. */
export function MessageMedia({ message, state }: { message: ThreadMessage; state: MediaState }) {
  const t = useTranslations('inbox')
  const [open, setOpen] = useState(false)
  const src = mediaSrc(message.id)
  const download = (
    <a href={mediaDownloadSrc(message.id)} download className={link}>
      <Download aria-hidden="true" className="size-3.5" />
      <span className="sr-only">{t('mediaState.download')}</span>
    </a>
  )

  if (state === 'loading' || state === 'unavailable' || state === 'expired') {
    return (
      <p
        className="flex items-center gap-1.5 text-sm text-muted-foreground"
        data-testid={`media-${state}`}
      >
        <ImageOff aria-hidden="true" className="size-4 shrink-0" />
        {t(`mediaState.${state}`)}
      </p>
    )
  }

  switch (message.media_kind) {
    case 'image':
      return (
        <div className="flex flex-col items-start gap-1">
          <Button
            type="button"
            variant="ghost"
            aria-label={t('mediaState.enlarge')}
            onClick={() => setOpen(true)}
            className="h-auto cursor-zoom-in overflow-hidden rounded-lg p-0"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- rota autenticada do app */}
            <img src={src} alt={t('media.image')} loading="lazy" className="max-h-72 max-w-full" />
          </Button>
          {download}
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="max-w-4xl">
              <DialogTitle className="sr-only">{t('media.image')}</DialogTitle>
              {/* eslint-disable-next-line @next/next/no-img-element -- rota autenticada do app */}
              <img
                src={src}
                alt={t('media.image')}
                className="max-h-[80vh] w-full object-contain"
              />
            </DialogContent>
          </Dialog>
        </div>
      )
    case 'sticker':
      // eslint-disable-next-line @next/next/no-img-element -- rota autenticada do app, não arquivo estático
      return <img src={src} alt={t('media.sticker')} loading="lazy" className="size-32" />
    case 'audio':
      return <audio controls preload="none" src={src} className="w-64 max-w-full" />
    case 'video':
      return (
        <div className="flex flex-col items-start gap-1">
          <video controls preload="metadata" src={src} className="max-h-72 max-w-full rounded-lg" />
          {download}
        </div>
      )
    default:
      return (
        <div className="flex items-center gap-2 text-sm">
          <FileText aria-hidden="true" className="size-5 shrink-0" />
          <a href={src} target="_blank" rel="noreferrer" className="min-w-0 truncate font-medium">
            {message.media_filename ||
              t(message.media_kind === 'document' ? 'media.document' : 'media.other')}
          </a>
          {download}
        </div>
      )
  }
}
