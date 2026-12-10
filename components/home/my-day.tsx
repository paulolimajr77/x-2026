'use client'
// "Seu dia" (1.22): contadores, barra de progresso e lista por hora. O alcance (só os meus ou a
// clínica toda) vem da permissão, resolvido no servidor; não há botão para trocar (1.22b).
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { formatInstant } from '@/lib/dates'
import { cardBadge } from '@/lib/agenda/badges'
import { minutesUntil, type HomeCounts, type HomeItem, type HomeScope } from '@/lib/home/overview'

const BADGE = {
  done: 'ok',
  no_show: 'danger',
  cancelled: 'neutral',
  scheduled: 'brand',
  unrecorded: 'warn',
} as const

export function MyDay({
  items,
  counts,
  scope,
  nowIso,
  timezone,
}: {
  items: HomeItem[]
  counts: HomeCounts
  scope: HomeScope
  nowIso: string
  timezone: string
}) {
  const t = useTranslations('home.myDay')
  const tTime = useTranslations('home.time')
  const tStatus = useTranslations('agenda')
  const locale = useLocale()
  const total = counts.done + counts.scheduled + counts.no_show + counts.cancelled
  const statusLabel = (badge: keyof typeof BADGE) => {
    if (badge === 'done') return tStatus('status.done')
    if (badge === 'no_show') return tStatus('status.no_show')
    if (badge === 'cancelled') return tStatus('status.cancelled')
    if (badge === 'unrecorded') return tStatus('badges.unrecorded')
    return tStatus('status.scheduled')
  }

  const until = (at: string) => {
    const minutes = minutesUntil(at, nowIso)
    return minutes < 60
      ? tTime('inMinutes', { minutes })
      : tTime('inHours', {
          hours: Math.floor(minutes / 60),
          minutes: String(minutes % 60).padStart(2, '0'),
        })
  }

  return (
    <Card className="min-w-0 gap-0 py-0 max-tab:py-0" data-testid="my-day">
      <div className="px-5 pt-[18px] max-tab:px-3.5">
        <h2 className="text-[1.1em] font-semibold text-ink">{t('title')}</h2>
      </div>

      <CardContent className="pt-3 pb-[18px] max-tab:px-3.5">
        <dl className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <Counter label={t('counters.done')} value={counts.done} />
          <Counter label={t('counters.scheduled')} value={counts.scheduled} />
          <Counter label={t('counters.noShow')} value={counts.no_show} />
          <Counter label={t('counters.cancelled')} value={counts.cancelled} />
        </dl>
        <Progress
          value={counts.done}
          max={Math.max(total, 1)}
          aria-label={t('progress')}
          className="mt-2.5"
        />

        {items.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <ul className="mt-3 flex flex-col">
            {items.map((item) => {
              const badge = cardBadge(item.status, item.ends_at, nowIso)
              return (
                <li
                  key={item.id}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t py-2.5 first:border-t-0"
                >
                  <div className="flex min-w-0 flex-1 items-baseline gap-3">
                    <span className="flex-none text-sm font-semibold tabular-nums text-ink">
                      {formatInstant(item.starts_at, locale, timezone, 'time')}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink">
                        {item.patient || t('unknownPatient')}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {item.service}
                        {scope === 'team' && item.professional ? ` · ${item.professional}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-none items-center gap-2">
                    <Badge variant={BADGE[badge ?? 'scheduled']}>
                      {statusLabel(badge ?? 'scheduled')}
                    </Badge>
                    {badge === null ? (
                      <span className="text-xs text-muted-foreground">{until(item.starts_at)}</span>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        <Link
          href="/agenda"
          className="mt-3 inline-flex text-sm font-bold text-primary-ink underline"
        >
          {t('openAgenda')}
        </Link>
      </CardContent>
    </Card>
  )
}

function Counter({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dt className="order-2 text-xs text-muted-foreground">{label}</dt>
      <dd className="order-1 text-sm font-bold text-ink">{value}</dd>
    </div>
  )
}
