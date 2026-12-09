'use client'
// "Voltar para pendente": confirma antes de desfazer um recebimento ou pagamento. A tela manda o
// updated_at que viu; se o lançamento mudou desde então, nada é desfeito. O motivo é obrigatório.
import { useTranslations } from 'next-intl'
import { useId, useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { reopenEntry } from '@/lib/finance/actions'
import type { FinanceEntry } from '@/lib/finance/view'
import { fullDay, useFinanceText, type Money } from './shared'

export function ReopenDialog({
  entry,
  money: format,
  onClose,
}: {
  entry: FinanceEntry
  money: Money
  onClose: () => void
}) {
  const t = useTranslations('finance')
  const { message } = useFinanceText()
  const clinic = useRenderedClinic()
  const [error, setError] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const reasonId = useId()
  const [pending, startTransition] = useTransition()
  const income = entry.kind === 'income'
  const reopen = () =>
    startTransition(async () => {
      const result = await reopenEntry(clinic, entry.id, entry.updatedAt, reason)
      if (result.ok) onClose()
      else setError(result.error)
    })
  return (
    <CenterDialog
      title={t('reopen.title')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('reopen.cancel')}
          </Button>
          <Button type="button" disabled={pending || reason.trim() === ''} onClick={reopen}>
            {t('reopen.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <Alert variant="danger">{message(error)}</Alert> : null}
        <p className="break-words">
          {t(income ? 'reopen.textIncome' : 'reopen.textExpense', {
            date: fullDay(entry.paidDay ?? entry.dueDate, format.locale),
          })}
        </p>
        <Field>
          <FieldLabel htmlFor={reasonId}>{t('reopen.reason')}</FieldLabel>
          <Input
            id={reasonId}
            value={reason}
            maxLength={200}
            autoComplete="off"
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </div>
    </CenterDialog>
  )
}
