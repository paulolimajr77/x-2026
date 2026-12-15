'use client'
// Linha pequena no meio do fio: quem assumiu, passou, pausou, devolveu, encerrou ou reabriu.
import { useTranslations } from 'next-intl'
import type { ThreadEvent } from '@/lib/inbox/types'

export function EventLine({ event }: { event: ThreadEvent }) {
  const t = useTranslations('inbox')
  // Pausar "até eu devolver" sem responsável também põe quem clicou.
  const kind =
    event.event_kind === 'ai_paused' && event.target_name ? 'ai_paused_claim' : event.event_kind
  const key = `events.${kind}.${event.author_name ? 'by' : 'anon'}`
  return (
    <li className="my-0.5 text-center" data-testid="thread-event">
      <span className="inline-block max-w-full rounded-full border bg-card px-3 py-0.5 text-xs break-words text-muted-foreground">
        {t(
          key as never,
          {
            actor: event.author_name ?? '',
            target: event.target_name || t('noName'),
          } as never,
        )}
      </span>
    </li>
  )
}
