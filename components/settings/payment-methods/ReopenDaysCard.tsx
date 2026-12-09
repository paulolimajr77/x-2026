'use client'
// Prazo (em dias) para voltar um recebimento a pendente: depois dele, só o Administrador reabre.
import { useTranslations } from 'next-intl'
import { useId, useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { setEntryReopenDays } from '@/lib/clinic/payment-actions'

export function ReopenDaysCard({ days, canEdit }: { days: number; canEdit: boolean }) {
  const t = useTranslations('paymentSettings')
  const clinic = useRenderedClinic()
  const id = useId()
  const [value, setValue] = useState(String(days))
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const save = () => {
    setError(null)
    startTransition(async () => {
      const result = await setEntryReopenDays(
        clinic,
        value.trim() === '' ? Number.NaN : Number(value),
      )
      if (!result.ok) setError(t.has(`errors.${result.error}` as never) ? result.error : 'generic')
    })
  }

  return (
    <Card data-testid="reopen-days" className="min-w-0">
      <CardContent className="flex flex-col gap-3">
        <h2 className="text-[1.1em] font-semibold">{t('reopenDays.title')}</h2>
        {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
        <Field>
          <FieldLabel htmlFor={id}>{t('reopenDays.label')}</FieldLabel>
          <Input
            id={id}
            type="number"
            inputMode="numeric"
            min={0}
            max={90}
            step={1}
            value={value}
            disabled={!canEdit}
            onChange={(e) => setValue(e.target.value)}
            className="max-w-32"
          />
          <FieldDescription>{t('reopenDays.hint')}</FieldDescription>
        </Field>
        {canEdit ? (
          <div>
            <Button type="button" disabled={pending} onClick={save}>
              {t('reopenDays.save')}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
