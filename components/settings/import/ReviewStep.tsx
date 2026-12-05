'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { importable, type ReviewItem, type ReviewState } from '@/lib/import/review'
import { nameKey } from '@/lib/import/validate'
import { cn } from '@/lib/utils'
import { ReportButton } from './report'

const FILTERS = ['ready', 'warning', 'error', 'duplicate'] as const
/** Mais que isto na tela não ajuda a conferir: a busca acha o resto. */
const SHOWN = 200

function matches(item: ReviewItem, query: string): boolean {
  const text = nameKey(query)
  if (!text) return true
  if (nameKey(item.name).includes(text)) return true
  const digits = query.replace(/\D/g, '')
  return (
    digits.length >= 3 &&
    [item.phone ?? '', item.taxSearch].some((value) => value.replace(/\D/g, '').includes(digits))
  )
}

export function ReviewStep({
  review,
  pending,
  onAnother,
  onConfirm,
}: {
  review: NonNullable<ReviewState['review']>
  pending: boolean
  onAnother: () => void
  onConfirm: () => void
}) {
  const t = useTranslations('patientImport')
  const { items, fileName } = review
  const count = (status: ReviewItem['status']) => items.filter((i) => i.status === status).length
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>(
    () => FILTERS.find((status) => count(status) > 0) ?? 'ready',
  )
  const [query, setQuery] = useState('')
  const going = items.filter((i) => importable(i.status)).length
  const active = items.filter((i) => i.active).length
  const found = items.filter((i) => i.status === filter && matches(i, query))

  return (
    <section className="flex flex-col gap-3">
      <p className="text-sm break-words text-muted-foreground">
        {t('review.summary', {
          name: fileName,
          total: items.length,
          active,
          inactive: items.length - active,
        })}
      </p>

      <div
        role="group"
        aria-label={t('review.filters')}
        className="grid grid-cols-2 gap-3 desk:grid-cols-4"
      >
        {FILTERS.map((status) => (
          <button
            key={status}
            type="button"
            data-testid={`import-card-${status}`}
            aria-pressed={filter === status}
            onClick={() => setFilter(status)}
            className={cn(
              'flex flex-col items-start gap-1 rounded-xl border bg-card px-4 py-3 text-left focus-visible:outline-3 focus-visible:outline-ring focus-visible:outline-solid',
              filter === status && 'border-brand bg-primary-soft',
            )}
          >
            <span className="text-[1.6em] leading-none font-bold text-ink">{count(status)}</span>
            <span className="text-sm font-semibold">{t(`review.cards.${status}`)}</span>
          </button>
        ))}
      </div>
      <p className="text-sm">{t(`review.hints.${filter}`)}</p>

      <Input
        type="search"
        value={query}
        maxLength={120}
        onChange={(event) => setQuery(event.target.value)}
        aria-label={t('review.search')}
        placeholder={t('review.search')}
        className="max-w-md"
      />

      <Card className="gap-0 py-0 max-tab:py-0">
        {found.length === 0 ? (
          <p className="px-4 py-6 text-center text-muted-foreground">{t('review.emptyGroup')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('review.patient')}</TableHead>
                <TableHead>{t('review.contact')}</TableHead>
                <TableHead>{t('review.situation')}</TableHead>
                <TableHead>{t('review.result')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {found.slice(0, SHOWN).map((item) => (
                <TableRow key={item.line}>
                  <TableCell className="whitespace-normal">
                    <span className="block font-semibold break-words">
                      {item.name || t('review.noName')}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {t('review.line', { line: item.line })}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="block">{item.phone ?? '—'}</span>
                    {item.taxId ? (
                      <span className="block text-xs text-muted-foreground">{item.taxId}</span>
                    ) : null}
                  </TableCell>
                  <TableCell>{item.active ? t('review.active') : t('review.inactive')}</TableCell>
                  <TableCell className="whitespace-normal">
                    <span className="block font-semibold">{t(`status.${item.status}`)}</span>
                    {[...item.errors, ...item.warnings].map((code) => (
                      <span key={code} className="block text-xs">
                        {t(`reasons.${code}`)}
                      </span>
                    ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      {found.length > SHOWN ? (
        <p className="text-xs text-muted-foreground">
          {t('review.more', { shown: SHOWN, total: found.length })}
        </p>
      ) : null}

      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t bg-background py-3">
        <p className="text-sm font-semibold" data-testid="import-footer">
          {t('review.footer', { count: going, out: items.length - going })}
        </p>
        <div className="flex flex-wrap gap-2.5">
          <ReportButton items={items} />
          <Button type="button" variant="outline" disabled={pending} onClick={onAnother}>
            {t('review.another')}
          </Button>
          <Button type="button" disabled={pending || going === 0} onClick={onConfirm}>
            {pending ? t('review.importing') : t('review.confirm', { count: going })}
          </Button>
        </div>
      </div>
    </section>
  )
}
