'use client'
// Pendências do Início (1.22): receitas vencidas e de hoje, atendimentos sem registro e cobrança
// a definir. Cada linha leva à tela que resolve. O banco só manda o que a pessoa pode ver.
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { formatMoney } from '@/lib/money'
import { pendingOverdue, pendingTotal, type HomePending } from '@/lib/home/overview'

export function PendingCard({
  pending,
  money,
}: {
  pending: HomePending
  money: { currency: 'BRL' | 'EUR'; locale: 'pt-BR' | 'pt-PT' }
}) {
  const t = useTranslations('home.pending')
  const total = pendingTotal(pending)
  const overdue = pendingOverdue(pending)

  return (
    <Card className="min-w-0 gap-0 py-0 max-tab:py-0" data-testid="pending-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-[18px] max-tab:px-3.5">
        <h2 className="text-[1.1em] font-semibold text-ink">{t('title')}</h2>
        <span className="text-xs text-muted-foreground">
          {t('items', { count: total })}
          {overdue > 0 ? ` · ${t('overdueCount', { count: overdue })}` : ''}
        </span>
      </div>

      <CardContent className="pt-2 pb-[18px] max-tab:px-3.5">
        {total === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <div className="flex flex-col">
            {pending.overdue || pending.due_today ? (
              <div>
                <p className="pt-1 pb-1 text-[0.72em] font-bold tracking-wide text-muted-foreground uppercase">
                  {t('finance')}
                </p>
                {pending.overdue ? (
                  <Row
                    href={pending.overdue.href}
                    label={t('overdue')}
                    value={`${formatMoney(pending.overdue.total_cents, money.currency, money.locale)} · ${pending.overdue.count}`}
                    badge={t('late')}
                  />
                ) : null}
                {pending.due_today ? (
                  <Row
                    href={pending.due_today.href}
                    label={t('dueToday')}
                    value={`${formatMoney(pending.due_today.total_cents, money.currency, money.locale)} · ${pending.due_today.count}`}
                    badge={t('toReceive')}
                  />
                ) : null}
              </div>
            ) : null}

            {pending.unrecorded || pending.unpriced ? (
              <div>
                <p className="pt-2 pb-1 text-[0.72em] font-bold tracking-wide text-muted-foreground uppercase">
                  {t('clinical')}
                </p>
                {pending.unrecorded ? (
                  <Row
                    href={pending.unrecorded.href}
                    label={t('unrecorded')}
                    value={String(pending.unrecorded.count)}
                  />
                ) : null}
                {pending.unpriced ? (
                  <Row
                    href={pending.unpriced.href}
                    label={t('unpriced')}
                    value={String(pending.unpriced.count)}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Row({
  href,
  label,
  value,
  badge,
}: {
  href: string
  label: string
  value: string
  badge?: string
}) {
  return (
    <Link
      href={href}
      className="flex min-h-11 items-center justify-between gap-2 rounded-lg px-1.5 py-1.5 hover:bg-muted focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
    >
      <span className="min-w-0 truncate text-sm text-ink">{label}</span>
      <span className="flex flex-none items-center gap-2">
        {badge ? <Badge variant="warn">{badge}</Badge> : null}
        <span className="text-sm font-semibold whitespace-nowrap text-ink">{value}</span>
      </span>
    </Link>
  )
}
