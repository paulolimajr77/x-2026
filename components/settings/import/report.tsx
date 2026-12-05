'use client'
import { Download } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import type { ReviewItem } from '@/lib/import/review'
import { rejectedReportCsv } from '@/lib/import/validate'

/** Baixa o relatório das linhas que ficam de fora (linha do arquivo e todos os motivos). */
export function ReportButton({ items }: { items: ReviewItem[] }) {
  const t = useTranslations('patientImport')

  function download() {
    const csv = rejectedReportCsv(items, {
      header: [t('report.line'), t('report.status'), t('report.reasons')],
      status: (status) => t(`status.${status}`),
      reason: (code) => t(`reasons.${code}`),
    })
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = t('report.fileName')
    link.click()
    URL.revokeObjectURL(url)
  }

  if (!items.some((item) => item.status === 'error' || item.status === 'duplicate')) return null
  return (
    <Button type="button" variant="outline" onClick={download}>
      <Download aria-hidden="true" />
      {t('review.report')}
    </Button>
  )
}
