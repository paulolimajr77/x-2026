'use client'
// Cancelar venda: janela de confirmação com o que será afetado e motivo opcional. Nunca grava no
// primeiro clique; o botão de confirmar fica desabilitado enquanto envia, e o motivo continua
// digitado se o banco recusar.
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cancelSale } from '@/lib/sales/actions'

const ERROR_KEYS: Record<
  string,
  | 'errors.clinicChanged'
  | 'errors.forbidden'
  | 'errors.generic'
  | 'errors.notFound'
  | 'errors.invalidValue'
  | 'errors.saleCancelled'
  | 'errors.invalidOwner'
  | 'errors.invalidReference'
> = {
  clinicChanged: 'errors.clinicChanged',
  forbidden: 'errors.forbidden',
  generic: 'errors.generic',
  notFound: 'errors.notFound',
  invalidValue: 'errors.invalidValue',
  saleCancelled: 'errors.saleCancelled',
  invalidOwner: 'errors.invalidOwner',
  invalidReference: 'errors.invalidReference',
}

export function CancelSaleDialog({
  saleId,
  serviceName,
  onClose,
  onCancelled,
}: {
  saleId: string
  serviceName: string
  onClose: () => void
  onCancelled: () => void
}) {
  const t = useTranslations('sales')
  const clinic = useRenderedClinic()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const message = (code: string) => {
    const key = ERROR_KEYS[code]
    return key ? t(key) : t('errors.generic')
  }

  const dispatch = (data: FormData) => {
    const reason = String(data.get('reason') ?? '').trim()
    setError(null)
    startTransition(async () => {
      const result = await cancelSale(clinic, saleId, reason === '' ? undefined : reason)
      if (result.ok) onCancelled()
      else setError(result.error)
    })
  }

  return (
    <CenterDialog
      testId="cancel-sale-dialog"
      title={t('list.cancel.title')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('list.cancel.dismiss')}
          </Button>
          <Button type="submit" form="cancel-sale-form" variant="destructive" disabled={pending}>
            {t('list.cancel.confirm')}
          </Button>
        </>
      }
    >
      <form
        id="cancel-sale-form"
        action={dispatch}
        onSubmit={keepValues(dispatch)}
        className="flex flex-col gap-3"
      >
        {error ? (
          <Alert variant="danger" role="alert">
            {message(error)}
          </Alert>
        ) : null}
        <p className="break-words">{t('list.cancel.text')}</p>
        <p className="text-xs break-words text-muted-foreground">{serviceName}</p>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          {t('list.cancel.reasonLabel')}
          <Textarea
            name="reason"
            maxLength={200}
            rows={3}
            placeholder={t('list.cancel.reasonPlaceholder')}
          />
        </label>
      </form>
    </CenterDialog>
  )
}
