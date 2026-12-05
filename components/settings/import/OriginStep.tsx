'use client'
import { FileSpreadsheet } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'

export function OriginStep({ onChoose }: { onChoose: () => void }) {
  const t = useTranslations('patientImport.origin')
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[1.1em] font-semibold text-ink">{t('title')}</h2>
      <Card className="max-w-xl">
        <CardContent className="flex flex-col items-start gap-2">
          <FileSpreadsheet aria-hidden="true" className="size-6 text-primary-ink" />
          <h3 className="font-semibold">{t('ownTitle')}</h3>
          <p className="text-sm text-muted-foreground">{t('ownText')}</p>
          <Button type="button" onClick={onChoose}>
            {t('choose')}
          </Button>
        </CardContent>
      </Card>
    </section>
  )
}
