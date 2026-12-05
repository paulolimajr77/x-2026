'use client'
import { Download, Upload } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { cn } from '@/lib/utils'

const TEMPLATE = '/configuracoes/importar/modelo'

export function FileStep({
  pending,
  onFile,
  onBack,
}: {
  pending: boolean
  onFile: (file: File) => void
  onBack: () => void
}) {
  const t = useTranslations('patientImport.file')
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)

  function take(files: FileList | null) {
    const file = files?.[0]
    if (file && !pending) onFile(file)
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[1.1em] font-semibold text-ink">{t('title')}</h2>
      <div className="grid items-start gap-4 desk:grid-cols-2">
        <Card className="min-w-0">
          <CardContent className="flex flex-col gap-3 text-sm">
            <h3 className="font-semibold">{t('how')}</h3>
            <ol className="flex list-decimal flex-col gap-2 pl-5">
              <li>
                <div className="flex flex-wrap gap-2.5">
                  {/* Download de arquivo: âncora comum, sem navegação do app. */}
                  <Button asChild variant="outline">
                    <a href={TEMPLATE} download>
                      <Download aria-hidden="true" />
                      {t('downloadXlsx')}
                    </a>
                  </Button>
                  <Button asChild variant="link" className="max-desk:min-h-11">
                    <a href={`${TEMPLATE}?formato=csv`} download>
                      {t('downloadCsv')}
                    </a>
                  </Button>
                </div>
              </li>
              <li>{t('fill')}</li>
              <li>{t('send')}</li>
            </ol>
            <p className="text-muted-foreground">{t('notImported')}</p>
          </CardContent>
        </Card>

        <div
          data-testid="import-drop"
          onDragOver={(event) => {
            event.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            event.preventDefault()
            setOver(false)
            take(event.dataTransfer.files)
          }}
          className={cn(
            'flex flex-col items-center gap-3 rounded-xl border border-dashed bg-card px-5 py-10 text-center',
            over && 'border-brand bg-primary-soft',
          )}
        >
          <Upload aria-hidden="true" className="size-7 text-primary-ink" />
          <p className="font-semibold">{t('drop')}</p>
          <Button type="button" disabled={pending} onClick={() => input.current?.click()}>
            {t('pick')}
          </Button>
          <input
            ref={input}
            type="file"
            accept=".csv,.xlsx"
            aria-label={t('pick')}
            tabIndex={-1}
            className="sr-only"
            onChange={(event) => {
              take(event.target.files)
              // O mesmo arquivo, corrigido, pode ser escolhido de novo.
              event.target.value = ''
            }}
          />
          <p className="text-xs text-muted-foreground">{t('accepts')}</p>
          <p role="status" className="text-sm empty:hidden">
            {pending ? t('reading') : null}
          </p>
        </div>
      </div>
      <div>
        <Button type="button" variant="outline" disabled={pending} onClick={onBack}>
          {t('back')}
        </Button>
      </div>
    </section>
  )
}
