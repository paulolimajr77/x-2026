'use client'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { reviewImport, runImport } from '@/lib/import/actions'
import { MAX_FILE_BYTES } from '@/lib/import/limits'
import type { ImportErrorKey, ReviewState, RunState } from '@/lib/import/review'
import { DoneStep } from './DoneStep'
import { FileStep } from './FileStep'
import { OriginStep } from './OriginStep'
import { ReviewStep } from './ReviewStep'

const STEPS = ['origin', 'file', 'review'] as const

type View =
  | { step: 'origin' }
  | { step: 'file' }
  | { step: 'review'; file: File; review: NonNullable<ReviewState['review']> }
  | {
      step: 'done'
      review: NonNullable<ReviewState['review']>
      result: NonNullable<RunState['result']>
    }

/**
 * Importação em passos: origem, arquivo, revisão e conclusão. O navegador guarda o arquivo e o
 * manda de novo na confirmação: quem decide o que entra é sempre o servidor.
 */
export function ImportView({ canViewPatients }: { canViewPatients: boolean }) {
  const t = useTranslations('patientImport')
  const clinic = useRenderedClinic()
  const [view, setView] = useState<View>({ step: 'origin' })
  const [error, setError] = useState<ImportErrorKey | null>(null)
  const [pending, startTransition] = useTransition()

  function upload(file: File) {
    const form = new FormData()
    form.set('file', file)
    return form
  }

  function read(file: File) {
    setError(null)
    // Maior que o limite nem sai do navegador (o servidor confere de novo).
    if (file.size > MAX_FILE_BYTES) return setError('file_too_large')
    startTransition(async () => {
      const state = await reviewImport(clinic, upload(file)).catch(() => null)
      if (state?.review) setView({ step: 'review', file, review: state.review })
      else setError(state?.error ?? 'generic')
    })
  }

  function confirm(file: File, review: NonNullable<ReviewState['review']>) {
    setError(null)
    startTransition(async () => {
      const state = await runImport(clinic, upload(file)).catch(() => null)
      if (state?.result) setView({ step: 'done', review, result: state.result })
      else setError(state?.error ?? 'generic')
    })
  }

  function go(step: 'origin' | 'file') {
    setError(null)
    setView({ step })
  }

  const current = view.step === 'done' ? STEPS.length : STEPS.indexOf(view.step)

  return (
    <div className="flex flex-col gap-4">
      <ol aria-label={t('steps.label')} className="flex flex-wrap gap-4 text-sm">
        {STEPS.map((step, index) => (
          <li
            key={step}
            aria-current={index === current ? 'step' : undefined}
            className={index === current ? 'font-bold text-primary-ink' : 'text-muted-foreground'}
          >
            {index + 1}. {t(`steps.${step}`)}
          </li>
        ))}
      </ol>

      {error ? <Alert variant="danger">{t(`errors.${error}`)}</Alert> : null}

      {view.step === 'origin' ? <OriginStep onChoose={() => go('file')} /> : null}
      {view.step === 'file' ? (
        <FileStep pending={pending} onFile={read} onBack={() => go('origin')} />
      ) : null}
      {view.step === 'review' ? (
        <ReviewStep
          review={view.review}
          pending={pending}
          onAnother={() => go('file')}
          onConfirm={() => confirm(view.file, view.review)}
        />
      ) : null}
      {view.step === 'done' ? (
        <DoneStep
          review={view.review}
          result={view.result}
          canViewPatients={canViewPatients}
          onAgain={() => go('file')}
        />
      ) : null}
    </div>
  )
}
