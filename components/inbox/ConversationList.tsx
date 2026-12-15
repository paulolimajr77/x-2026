'use client'
import { Search } from 'lucide-react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { formatInstant, todayIn } from '@/lib/dates'
import { initials } from '@/lib/display-name'
import { mediaLabelKey } from '@/lib/inbox/merge'
import {
  AI_FILTERS,
  INBOX_FILTERS,
  type InboxChannel,
  type InboxCounts,
  type InboxQuery,
  type InboxRow,
} from '@/lib/inbox/types'
import { cn } from '@/lib/utils'
import { ConversationBadges } from './ConversationBadges'

export function ConversationList({
  rows,
  counts,
  channels,
  timezone,
  query,
  openId,
  ai,
  now,
  onQuery,
  onMore,
}: {
  rows: InboxRow[]
  counts: InboxCounts
  channels: InboxChannel[]
  timezone: string
  query: InboxQuery
  openId: string | null
  ai: boolean
  /** "Agora" da lista: anda quando uma pausa vence. */
  now: Date
  onQuery: (next: InboxQuery) => void
  onMore: (() => void) | null
}) {
  const t = useTranslations('inbox')
  return (
    <>
      <div className="flex flex-col gap-2.5 border-b px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-ink">{t('title')}</h1>
          <NativeSelect
            aria-label={t('channelLabel')}
            className="max-w-[180px]"
            value={query.channelId ?? ''}
            onChange={(e) => onQuery({ ...query, channelId: e.target.value || null })}
          >
            <NativeSelectOption value="">{t('allChannels')}</NativeSelectOption>
            {channels.map((c) => (
              <NativeSelectOption key={c.id} value={c.id}>
                {c.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="relative">
          <Search
            aria-hidden="true"
            className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            className="pl-9"
            maxLength={100}
            aria-label={t('search')}
            placeholder={t('search')}
            value={query.search}
            onChange={(e) => onQuery({ ...query, search: e.target.value })}
          />
        </div>
        <div role="group" aria-label={t('filtersLabel')} className="flex flex-wrap gap-1.5">
          {INBOX_FILTERS.filter((f) => ai || !AI_FILTERS.includes(f)).map((f) => (
            <Button
              key={f}
              type="button"
              size="sm"
              variant="outline"
              aria-pressed={query.filter === f}
              className={cn(
                'rounded-full',
                query.filter === f && 'border-ink bg-ink text-card hover:bg-ink hover:text-card',
              )}
              onClick={() => onQuery({ ...query, filter: f })}
            >
              {t(`filters.${f}`)}
              {f === 'no_patient' && counts.no_patient > 0 ? ` ${counts.no_patient}` : ''}
              {f === 'waiting_human' && counts.waiting_human > 0
                ? ` · ${counts.waiting_human}`
                : ''}
            </Button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {rows.length === 0 ? (
          <p role="status" className="px-4 py-6 text-center text-sm text-muted-foreground">
            {t('empty')}
          </p>
        ) : (
          <ul>
            {rows.map((row) => (
              <li key={row.id}>
                <ConversationItem
                  row={row}
                  timezone={timezone}
                  active={row.id === openId}
                  ai={ai}
                  now={now}
                />
              </li>
            ))}
          </ul>
        )}
        {onMore ? (
          <div className="p-3 text-center">
            <Button type="button" variant="outline" size="sm" onClick={onMore}>
              {t('loadMore')}
            </Button>
          </div>
        ) : null}
      </div>
    </>
  )
}

function ConversationItem({
  row,
  timezone,
  active,
  ai,
  now,
}: {
  row: InboxRow
  timezone: string
  active: boolean
  ai: boolean
  now: Date
}) {
  const t = useTranslations('inbox')
  const locale = useLocale()
  const media = mediaLabelKey(row.preview_kind)
  const isToday = todayIn(timezone, new Date(row.last_message_at)) === todayIn(timezone)
  return (
    <Link
      href={`/conversas/${row.id}`}
      aria-current={active ? 'page' : undefined}
      data-testid="conversation-item"
      className={cn(
        'flex gap-3 border-b px-4 py-3 outline-none hover:bg-muted focus-visible:bg-muted',
        active && 'bg-primary-soft hover:bg-primary-soft',
      )}
    >
      <Avatar>
        <AvatarFallback>{initials(row.shown_name)}</AvatarFallback>
      </Avatar>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate font-bold text-ink">{row.shown_name}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {formatInstant(row.last_message_at, locale, timezone, isToday ? 'time' : 'dayMonth')}
          </span>
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-sm text-muted-foreground">
            {row.preview || (media ? t(media as never) : '')}
          </span>
          {row.unread_count > 0 ? (
            <span className="min-w-5 shrink-0 rounded-full bg-primary px-1.5 text-center text-xs font-bold text-primary-foreground">
              <span aria-hidden="true">{row.unread_count}</span>
              <span className="sr-only">{t('unread', { count: row.unread_count })}</span>
            </span>
          ) : null}
        </span>
        <ConversationBadges row={row} now={now} timezone={timezone} ai={ai} />
      </span>
    </Link>
  )
}
