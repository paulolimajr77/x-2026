'use client'
// Prazo (em horas) para o paciente desmarcar ou remarcar sem perder a sessão (1.34); 0 desliga.
import { useTranslations } from 'next-intl'
import { useId, useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { setCancelDeadline } from '@/lib/clinic/hours-actions'

export function CancelDeadlineCard({ hours, canEdit }: { hours: number; canEdit: boolean }) {
  const t = useTranslations('hours')
  const clinic = useRenderedClinic()
  const id = useId()
  const [value, setValue] = useState(String(hours))
  const [result, setResult] = useState<{ error: string | null } | null>(null)
  const [pending, startTransition] = useTransition()

  const save = () => {
    setResult(null)
    startTransition(async () => {
      let error: string | null
      try {
        error = (await setCancelDeadline(clinic, value.trim() === '' ? Number.NaN : Number(value)))
          .error
      } catch {
        error = 'generic'
      }
      setResult({ error })
    })
  }

  return (
    <Card data-testid="cancel-deadline" className="min-w-0">
      <CardContent className="flex flex-col gap-3">
        <h2 className="text-[1.1em] font-semibold">{t('cancelDeadline.title')}</h2>
        <Field>
          <FieldLabel htmlFor={id}>{t('cancelDeadline.label')}</FieldLabel>
          <Input
            id={id}
            type="number"
            inputMode="numeric"
            min={0}
            max={168}
            step={1}
            value={value}
            disabled={!canEdit}
            onChange={(e) => setValue(e.target.value)}
            className="max-w-32"
          />
          <FieldDescription>{t('cancelDeadline.hint')}</FieldDescription>
        </Field>
        {result?.error ? (
          <Alert variant="danger">
            {t.has(`errors.${result.error}` as never)
              ? t(`errors.${result.error}` as never)
              : t('errors.generic')}
          </Alert>
        ) : result ? (
          <Alert variant="ok" role="status">
            {t('cancelDeadline.saved')}
          </Alert>
        ) : null}
        {canEdit ? (
          <div>
            <Button type="button" variant="outline" disabled={pending} onClick={save}>
              {t('cancelDeadline.save')}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
