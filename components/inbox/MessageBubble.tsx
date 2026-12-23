'use client'
import { TriangleAlert } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { citationsOf } from '@/lib/inbox/citations'
import { formatInstant } from '@/lib/dates'
import { mediaLabelKey, noRetryReason } from '@/lib/inbox/merge'
import type { ThreadMessage } from '@/lib/inbox/types'
import { CitationsButton } from './CitationsButton'
import { MessageMedia } from './media/MessageMedia'
import { mediaStateOf } from './media/media-utils'
import { cn } from '@/lib/utils'

/** Balão: paciente à esquerda; equipe, IA e automáticas à direita. */
export function MessageBubble({
  message,
  contactName,
  timezone,
  onRetry,
}: {
  message: ThreadMessage
  contactName: string
  timezone: string
  /** null = quem vê não responde. false = não foi: o botão volta. */
  onRetry: ((id: string) => Promise<boolean>) | null
}) {
  const t = useTranslations('inbox')
  const locale = useLocale()
  // Preso até a mensagem vir de novo do servidor: o segundo clique daria um erro falso.
  const [retried, setRetried] = useState<ThreadMessage | null>(null)
  const out = message.direction === 'out'
  const failed = out && message.status === 'failed'
  const noRetry = noRetryReason(message.error_code, message.message_text)
  const ai = message.author_kind === 'agent'
  // O relógio lido na montagem: a mensagem nova chega por evento e desenha de novo.
  const [now] = useState(() => Date.now())
  const mediaState = mediaStateOf(message, now)
  const media = mediaState === 'none' ? mediaLabelKey(message.media_kind) : null
  const author = !out
    ? contactName
    : ai
      ? t('ai')
      : message.author_kind === 'user'
        ? message.author_name || t('team')
        : t('automation')
  const status = `status.${message.status}`

  return (
    <li className={cn('flex', out && 'justify-end')} data-testid="message">
      <div
        className={cn(
          'flex max-w-[78%] flex-col gap-1 rounded-xl border bg-card px-3 py-2 max-tab:max-w-[88%]',
          out && message.author_kind === 'user' && 'border-transparent bg-primary-soft',
          out && ai && 'border-transparent bg-ai-soft',
          out && message.author_kind !== 'user' && !ai && 'border-transparent bg-muted',
          failed && 'border-danger',
        )}
      >
        {author ? (
          <span className={cn('text-xs font-bold text-muted-foreground', ai && 'text-ai-ink')}>
            {author}
          </span>
        ) : null}
        {media ? <span className="text-sm font-semibold">{t(media as never)}</span> : null}
        {mediaState !== 'none' ? <MessageMedia message={message} state={mediaState} /> : null}
        {message.message_text ? (
          <p className="text-sm break-words whitespace-pre-wrap">{message.message_text}</p>
        ) : null}
        {message.transcript ? (
          <p className="text-sm break-words text-muted-foreground italic">
            {t('transcript')}: {message.transcript}
          </p>
        ) : null}
        {ai ? <CitationsButton citations={citationsOf(message.citations)} /> : null}
        <span className="flex flex-wrap items-center justify-end gap-x-1.5 text-xs text-muted-foreground">
          <span>{formatInstant(message.created_at, locale, timezone, 'time')}</span>
          {out && !failed && t.has(status as never) ? <span>{t(status as never)}</span> : null}
        </span>
        {failed ? (
          <span className="flex flex-wrap items-center justify-end gap-2 text-xs text-danger">
            <span className="inline-flex items-center gap-1">
              <TriangleAlert aria-hidden="true" className="size-3.5" />
              {t('status.failed')}
            </span>
            {noRetry ? (
              <span className="basis-full text-right">{t(noRetry)}</span>
            ) : onRetry && message.author_kind === 'user' ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={retried === message}
                onClick={async () => {
                  setRetried(message)
                  if (!(await onRetry(message.id))) setRetried(null)
                }}
              >
                {t('retry')}
              </Button>
            ) : null}
          </span>
        ) : null}
      </div>
    </li>
  )
}
