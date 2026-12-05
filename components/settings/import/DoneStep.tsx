'use client'
import { CircleCheck } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { ReviewState, RunState } from '@/lib/import/review'
import { ReportButton } from './report'

export function DoneStep({
  review,
  result,
  canViewPatients,
  onAgain,
}: {
  review: NonNullable<ReviewState['review']>
  result: NonNullable<RunState['result']>
  canViewPatients: boolean
  onAgain: () => void
}) {
  const t = useTranslations('patientImport.done')
  return (
    <Card className="max-w-xl" data-testid="import-done">
      <CardContent className="flex flex-col items-start gap-3" role="status">
        <CircleCheck aria-hidden="true" className="size-8 text-ok" />
        <h2 className="text-[1.2em] font-semibold text-ink">
          {t('title', { count: result.imported })}
        </h2>
        {result.imported > 0 ? <p>{t('inList')}</p> : null}
        {result.skipped > 0 ? <p>{t('duplicates', { count: result.skipped })}</p> : null}
        {result.errors > 0 ? <p>{t('errors', { count: result.errors })}</p> : null}
        <div className="flex flex-wrap gap-2.5">
          {canViewPatients ? (
            <Button asChild>
              <Link href="/pacientes">{t('view')}</Link>
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={onAgain}>
            {t('again')}
          </Button>
          <ReportButton items={review.items} />
        </div>
      </CardContent>
    </Card>
  )
}
