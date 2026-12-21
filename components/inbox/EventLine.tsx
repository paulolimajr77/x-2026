'use client'
// Linha pequena no meio do fio: quem assumiu, passou, pausou, devolveu, encerrou ou reabriu.
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import type { ThreadEvent } from '@/lib/inbox/types'

const PILL =
  'inline-block max-w-full rounded-full border bg-card px-3 py-0.5 text-xs break-words text-muted-foreground'

/** "A IA não enviou": a trava e, recolhido, o texto que ela barrou (texto puro, nunca HTML). */
function VetoLine({ detail }: { detail: NonNullable<ThreadEvent['event_detail']> }) {
  const t = useTranslations('inbox')
  const [open, setOpen] = useState(false)
  const gateKey = `events.ai_veto.gates.${detail.gate}`
  const gate = t.has(gateKey as never) ? t(gateKey as never) : detail.gate
  return (
    <li className="my-0.5 text-center" data-testid="thread-event">
      <span className={PILL}>{t('events.ai_veto.line', { gate })}</span>
      <div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="text-muted-foreground underline"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {t(open ? 'events.ai_veto.hide' : 'events.ai_veto.show')}
        </Button>
        {open && (
          <p className="mx-auto mt-1 max-w-md rounded-md border bg-card px-3 py-1 text-xs break-words whitespace-pre-wrap text-muted-foreground">
            {detail.text}
          </p>
        )}
      </div>
    </li>
  )
}

export function EventLine({ event }: { event: ThreadEvent }) {
  const t = useTranslations('inbox')
  if (event.event_kind === 'ai_veto' && event.event_detail) {
    return <VetoLine detail={event.event_detail} />
  }
  // Pausar "até eu devolver" sem responsável também põe quem clicou.
  const kind =
    event.event_kind === 'ai_paused' && event.target_name ? 'ai_paused_claim' : event.event_kind
  const key = `events.${kind}.${event.author_name ? 'by' : 'anon'}`
  return (
    <li className="my-0.5 text-center" data-testid="thread-event">
      <span className={PILL}>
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
