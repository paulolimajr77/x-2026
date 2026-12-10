'use client'
import { useTranslations } from 'next-intl'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { StatusBadge, type ShownBadge } from './status-badge'

const ORDER: ShownBadge[] = [
  'done',
  'no_show',
  'cancelled',
  'late_cancelled',
  'pending_payment',
  'unrecorded',
]

const HINT: Record<ShownBadge, string> = {
  done: 'badges.doneHint',
  no_show: 'badges.noShowHint',
  cancelled: 'badges.cancelledHint',
  late_cancelled: 'badges.lateCancelledHint',
  unrecorded: 'badges.unrecordedHint',
  pending_payment: 'badges.pendingPaymentHint',
}

/** O que cada selo do cartão quer dizer, aberto pelo menu "…" da agenda. */
export function BadgeLegend({ onClose }: { onClose: () => void }) {
  const t = useTranslations('agenda')
  return (
    <CenterDialog
      title={t('badges.legend')}
      onClose={onClose}
      testId="badge-legend"
      header={<p className="mt-1 text-xs text-muted-foreground">{t('badges.legendHint')}</p>}
    >
      <dl className="flex flex-col gap-3" data-testid="badge-legend-list">
        {ORDER.map((badge) => (
          <div key={badge} className="flex items-start gap-3">
            <dt className="flex-none">
              <StatusBadge badge={badge} />
            </dt>
            <dd className="min-w-0 text-muted-foreground">{t(HINT[badge] as never)}</dd>
          </div>
        ))}
      </dl>
    </CenterDialog>
  )
}
