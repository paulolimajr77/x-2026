'use client'
// Cancelar venda: a janela de confirmação do projeto (ConfirmDialog) com o que será afetado e
// motivo opcional. Nunca grava no primeiro clique; o botão fica desabilitado enquanto envia e o
// motivo continua digitado se o banco recusar.
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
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
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const message = (code: string) => {
    const key = ERROR_KEYS[code]
    return key ? t(key) : t('errors.generic')
  }

  const confirm = () => {
    const trimmed = reason.trim()
    setError(null)
    startTransition(async () => {
      const result = await cancelSale(clinic, saleId, trimmed === '' ? undefined : trimmed)
      if (result.ok) onCancelled()
      else setError(result.error)
    })
  }

  return (
    <ConfirmDialog
      testId="cancel-sale-dialog"
      title={t('list.cancel.title')}
      confirmLabel={t('list.cancel.confirm')}
      pending={pending}
      error={error ? message(error) : null}
      onConfirm={confirm}
      onClose={onClose}
      description={
        <span className="flex flex-col gap-3 text-left">
          <span className="break-words">{t('list.cancel.text')}</span>
          <span className="text-xs break-words text-muted-foreground">{serviceName}</span>
          <label className="flex flex-col gap-1.5 text-sm font-semibold">
            {t('list.cancel.reasonLabel')}
            <Textarea
              name="reason"
              maxLength={200}
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t('list.cancel.reasonPlaceholder')}
            />
          </label>
        </span>
      }
    />
  )
}
