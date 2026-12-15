'use client'
// Selos da linha, todos a partir de conversationCommand (B6Caixa). Os de IA só com o módulo.
import { Sparkles } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { conversationCommand, pauseEndLabel } from '@/lib/inbox/command'
import type { InboxRow } from '@/lib/inbox/types'

export function ConversationBadges({
  row,
  now,
  timezone,
  ai,
}: {
  row: InboxRow
  now: Date
  timezone: string
  ai: boolean
}) {
  const t = useTranslations('inbox')
  const locale = useLocale()
  const command = conversationCommand(row, now)
  const state = () => {
    if (!ai || row.status === 'closed' || command.who === 'person') return null
    if (command.who === 'internal') return <Badge variant="neutral">{t('badges.internal')}</Badge>
    if (command.who === 'ai') {
      return (
        <Badge variant="ai">
          <Sparkles aria-hidden="true" />
          {t('badges.aiActive')}
        </Badge>
      )
    }
    // "Aguarda pessoa" é o do banco (e do filtro): pediu e a equipe ainda não respondeu.
    if (row.waiting_human) return <Badge variant="warn">{t('badges.waiting')}</Badge>
    return (
      <Badge variant="neutral">
        {command.pausedUntil
          ? t('badges.aiPausedUntil', {
              time: pauseEndLabel(command.pausedUntil, now, locale, timezone, (time) =>
                t('pauseTomorrow', { time }),
              ),
            })
          : t('badges.aiPaused')}
      </Badge>
    )
  }
  return (
    <span className="flex flex-wrap gap-1">
      <Badge variant="neutral">{row.channel_name}</Badge>
      {row.has_patient ? null : <Badge variant="warn">{t('noPatient')}</Badge>}
      {row.status === 'closed' ? <Badge variant="neutral">{t('closed')}</Badge> : null}
      {state()}
      {command.who === 'person' ? (
        <Badge variant="brand" className="max-w-full">
          <span className="truncate">{row.assignee_name || t('noName')}</span>
        </Badge>
      ) : null}
    </span>
  )
}
