'use client'
// Os quadros da ficha: próxima consulta, sessões restantes dos pacotes, última visita e financeiro.
import { useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import type { SaleBalance } from '@/lib/patients/packages'
import { recordLabel } from './record-facts'

// undefined = sem permissão (o quadro não aparece); null = nada a mostrar.
export type RecordCardsData = {
  next?: { when: string; detail: string | null } | null
  lastVisit?: { ago: string; date: string } | null
  packages?: {
    remaining: number
    quantity: number
    scheduled: number
    unscheduled: number
    items: (SaleBalance & { unscheduled: number })[]
  }
  finance?: { open: string; overdueCount: number }
}

export function RecordCards({ cards }: { cards: RecordCardsData }) {
  const t = useTranslations('patients')
  const label = (key: string) => recordLabel(t, key)
  const card =
    'flex min-w-0 flex-col items-start gap-1.5 rounded-xl border bg-card p-5 break-words max-tab:p-3.5'
  const cardTitle = 'text-sm text-muted-foreground'
  const value = 'text-lg font-bold text-ink'
  const caption = 'text-xs text-muted-foreground'

  return (
    <section className="grid grid-cols-2 gap-3 desk:grid-cols-4" data-testid="record-cards">
      {cards.next !== undefined ? (
        <div className={card}>
          <p className={cardTitle}>{label('cardNext')}</p>
          <p className={value}>{cards.next?.when ?? label('none')}</p>
          {cards.next?.detail ? <p className={caption}>{cards.next.detail}</p> : null}
        </div>
      ) : null}
      {cards.packages ? <PackagesCard className={card} packages={cards.packages} /> : null}
      {cards.lastVisit !== undefined ? (
        <div className={card}>
          <p className={cardTitle}>{label('cardLastVisit')}</p>
          <p className={value}>{cards.lastVisit?.ago ?? label('none')}</p>
          {cards.lastVisit ? (
            <p className={caption}>{t('record.visitOn', { date: cards.lastVisit.date })}</p>
          ) : null}
        </div>
      ) : null}
      {cards.finance ? (
        <div className={card}>
          <p className={cardTitle}>{label('cardFinance')}</p>
          <p className={value}>{t('record.openValue', { value: cards.finance.open })}</p>
          {cards.finance.overdueCount > 0 ? (
            <>
              <Badge variant="danger">{label('overdueBadge')}</Badge>
              <p className={caption}>
                {t('record.parcels', { count: cards.finance.overdueCount })}
              </p>
            </>
          ) : (
            <p className={caption}>{label('nothingOverdue')}</p>
          )}
        </div>
      ) : null}
    </section>
  )
}

function PackagesCard({
  className,
  packages,
}: {
  className: string
  packages: NonNullable<RecordCardsData['packages']>
}) {
  const t = useTranslations('patients.record')
  const caption = 'text-xs text-muted-foreground'
  const [first] = packages.items
  return (
    <div className={className}>
      <p className="text-sm text-muted-foreground">{t('cardRemaining')}</p>
      {first ? (
        <>
          <p className="text-lg font-bold text-ink">
            {t('remainingShort', { remaining: packages.remaining, total: packages.quantity })}
          </p>
          <Progress
            aria-label={t('cardRemaining')}
            value={packages.remaining}
            max={packages.quantity}
          />
          <p className={caption}>
            {t('split', { scheduled: packages.scheduled, open: packages.unscheduled })}
          </p>
          {packages.items.length === 1 && first.validUntil ? (
            <p className={caption}>{t('validUntil', { date: first.validUntil })}</p>
          ) : null}
          {packages.items.length > 1 ? (
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="link" className="h-auto p-0 max-tab:min-h-11">
                  {t('packagesSee', { count: packages.items.length })}
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className="max-h-96 overflow-y-auto"
                data-testid="packages-popover"
              >
                <p className="font-bold">{t('packagesTitle')}</p>
                <p className={caption}>
                  {t('packagesSummary', {
                    remaining: packages.remaining,
                    total: packages.quantity,
                    count: packages.items.length,
                  })}
                </p>
                {packages.items.map((item) => (
                  <div key={item.id} className="flex flex-col gap-1 border-t pt-2">
                    <p className="font-medium">{item.service}</p>
                    <p className={caption}>
                      {t('balance', { remaining: item.remaining, quantity: item.quantity })}
                      {item.validUntil ? ` · ${t('validUntil', { date: item.validUntil })}` : ''}
                    </p>
                    <Progress
                      aria-label={item.service}
                      value={item.remaining}
                      max={item.quantity}
                    />
                    <p className={caption}>{t('doneCount', { count: item.done })}</p>
                    <p className={caption}>
                      {t('split', { scheduled: item.scheduled, open: item.unscheduled })}
                    </p>
                  </div>
                ))}
              </PopoverContent>
            </Popover>
          ) : null}
        </>
      ) : (
        <p className="text-lg font-bold text-ink">{t('noPackages')}</p>
      )}
    </div>
  )
}
