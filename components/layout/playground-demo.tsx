'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { EmptyState } from './EmptyState'
import { PageHeader } from './PageHeader'
import { SidePanel } from './SidePanel'
import { VideoBanner } from './VideoBanner'

/** Demonstração dos componentes de layout. Só existe com E2E_UI_PLAYGROUND=true. */
export function PlaygroundDemo() {
  const t = useTranslations('playground')
  const [open, setOpen] = useState(false)
  // Campo controlado: cada tecla renderiza de novo (o foco não pode se perder).
  const [text, setText] = useState('')

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <PageHeader
        title={t('title')}
        actions={
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="rounded-md bg-brand px-3 py-2 text-sm text-primary-foreground"
          >
            {t('openPanel')}
          </button>
        }
      />
      <VideoBanner
        title={t('videoTitle')}
        description={t('videoDescription')}
        href="https://example.com"
      />
      <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} />
      <SidePanel
        open={open}
        onClose={() => setOpen(false)}
        title={t('panelTitle')}
        actionLabel={t('panelAction')}
        onAction={() => setOpen(false)}
      >
        <input
          aria-label={t('panelTitle')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-full rounded-md border px-2 py-1"
        />
      </SidePanel>
    </main>
  )
}
