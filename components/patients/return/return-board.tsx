'use client'
// O quadro da fila de retorno: uma coluna por faixa e Inativos recolhido à parte.
import { ChevronDown, ChevronUp } from 'lucide-react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { formatCivilDate } from '@/lib/dates'
import type { ReturnBucket, ReturnCounts } from '@/lib/patients/return'
import { cn } from '@/lib/utils'
import type { ReturnRow } from './return-panel'
import { RowActions, type Actions } from './return-row-menu'

/** Colunas do quadro, na ordem da tela; Inativos fica recolhido à parte. */
const BOARD_BUCKETS = ['90_plus', '60_90', '30_60', '0_30'] as const

/** Cor da faixa; nunca é a única informação (o nome da faixa vai sempre ao lado). */
const DOT: Record<ReturnBucket, string> = {
  '90_plus': 'bg-danger',
  '60_90': 'bg-warn',
  '30_60': 'bg-primary',
  '0_30': 'bg-ok',
  inactive: 'bg-muted-foreground',
}

export function Dot({ bucket }: { bucket: ReturnBucket }) {
  return <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', DOT[bucket])} />
}

type ReturnT = ReturnType<typeof useTranslations<'patients.return'>>

export const shortDate = (day: string, locale: string) => formatCivilDate(day, locale, 'short')
export const daysText = (t: ReturnT, row: ReturnRow) =>
  row.days === 0 ? t('visitedToday') : t('daysAgo', { days: row.days })

export function ReturnBoard({
  visible,
  q,
  counts,
  menu,
  onMenuChange,
  actions,
  inactiveOpen,
  onInactiveOpenChange,
}: {
  visible: ReturnRow[]
  q: string
  counts: ReturnCounts
  menu: string | null
  onMenuChange: (id: string | null) => void
  actions: Actions
  inactiveOpen: boolean
  onInactiveOpenChange: (open: boolean) => void
}) {
  const t = useTranslations('patients.return')
  const locale = useLocale()

  const boardCard = (row: ReturnRow) => (
    <li key={row.id} className="flex items-start gap-1 rounded-lg border bg-card p-2">
      <div className="min-w-0 flex-1">
        <Link
          href={`/pacientes/${row.id}`}
          className="inline-flex min-h-11 items-center font-semibold break-words text-ink hover:underline"
        >
          {row.name}
        </Link>
        <p className="text-xs text-muted-foreground">{daysText(t, row)}</p>
        <p className="text-xs break-words text-muted-foreground">
          {[row.professionalName, row.phone].filter(Boolean).join(' · ')}
        </p>
        {row.has_future_appointment ? (
          <p className="mt-1 inline-flex min-h-6 items-center rounded-full bg-ok-soft px-2 text-xs font-semibold text-ok">
            {t('scheduledTag')}
          </p>
        ) : null}
        {row.endedPackageService && row.endedPackageLastOn ? (
          <p
            data-testid="return-ended-tag"
            className="mt-1 inline-flex min-h-6 items-center rounded-full bg-warn-soft px-2 text-xs font-semibold text-warn"
          >
            {t('endedTag', {
              service: row.endedPackageService,
              date: shortDate(row.endedPackageLastOn, locale),
            })}
          </p>
        ) : null}
      </div>
      <RowActions
        row={row}
        open={menu === row.id}
        onOpenChange={(open) => onMenuChange(open ? row.id : null)}
        actions={actions}
      />
    </li>
  )

  // A fila vem em páginas: sem busca, o número da coluna é o do banco inteiro (não o da página).
  const bucketCount = (bucket: ReturnBucket, onPage: number) => (q === '' ? counts[bucket] : onPage)

  const boardColumn = (bucket: ReturnBucket) => {
    const cards = visible.filter((row) => row.bucket === bucket)
    const count = bucketCount(bucket, cards.length)
    return (
      <section
        key={bucket}
        aria-label={t(`bucket.${bucket}` as never)}
        className="flex min-w-0 flex-col gap-2 rounded-xl border bg-muted/40 p-3"
        data-testid={`return-board-${bucket}`}
      >
        <h2 className="flex items-center gap-2 font-heading text-sm font-semibold text-foreground">
          <Dot bucket={bucket} />
          {t(`bucket.${bucket}` as never)}
          <span className="text-xs font-semibold text-muted-foreground">{count}</span>
        </h2>
        {count === 0 ? (
          <p className="text-xs text-muted-foreground">{t('board.empty')}</p>
        ) : cards.length > 0 ? (
          <ul className="flex flex-col gap-2">{cards.map(boardCard)}</ul>
        ) : null}
      </section>
    )
  }

  const inactiveCount = bucketCount(
    'inactive',
    visible.filter((row) => row.bucket === 'inactive').length,
  )

  return (
    <div className="grid gap-3 tab:grid-cols-2 desk:grid-cols-5">
      {BOARD_BUCKETS.map(boardColumn)}
      {inactiveOpen ? (
        <div className="flex min-w-0 flex-col gap-2">
          {boardColumn('inactive')}
          <Button
            type="button"
            variant="outline"
            onClick={() => onInactiveOpenChange(false)}
            data-testid="return-board-inactive-toggle"
          >
            <ChevronUp aria-hidden="true" />
            {t('board.inactiveHide')}
          </Button>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col">
          <Button
            type="button"
            variant="outline"
            className="justify-between"
            onClick={() => onInactiveOpenChange(true)}
            data-testid="return-board-inactive-toggle"
          >
            <span className="flex items-center gap-2">
              <Dot bucket="inactive" />
              {t('board.inactiveShow', { count: inactiveCount })}
            </span>
            <ChevronDown aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  )
}
