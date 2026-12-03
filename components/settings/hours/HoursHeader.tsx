'use client'
import { Check, TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { confirmBusinessHours } from '@/lib/clinic/hours-actions'

/**
 * Cabeçalho de "Horários e feriados". Enquanto os horários não foram confirmados, mostra o botão
 * "Confirmar horários" e o aviso do que falta; os dois somem depois da primeira confirmação.
 */
export function HoursHeader({ needsConfirm }: { needsConfirm: boolean }) {
  const t = useTranslations('hours')
  const clinic = useRenderedClinic()
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const confirm = () =>
    start(async () => {
      const result = await confirmBusinessHours(clinic)
      setError(result.ok ? null : result.error)
    })

  return (
    <>
      <SettingsHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          needsConfirm ? (
            <Button type="button" disabled={pending} onClick={confirm}>
              <Check aria-hidden="true" />
              {pending ? t('confirm.confirming') : t('confirm.button')}
            </Button>
          ) : null
        }
      />
      {needsConfirm ? (
        <Alert variant="warn" role="note" data-testid="confirm-hours-bar" className="mb-4">
          <TriangleAlert aria-hidden="true" />
          <AlertDescription>{t('confirm.text')}</AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="danger" className="mb-4">
          {t.has(`errors.${error}` as never) ? t(`errors.${error}` as never) : t('errors.generic')}
        </Alert>
      ) : null}
    </>
  )
}
