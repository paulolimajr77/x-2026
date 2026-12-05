'use client'
// "Voltar para pendente": confirma antes de desfazer um recebimento ou pagamento. A tela manda o
// updated_at que viu; se o lançamento mudou desde então, nada é desfeito.
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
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
  const [pending, startTransition] = useTransition()
  const income = entry.kind === 'income'
  const reopen = () =>
    startTransition(async () => {
      const result = await reopenEntry(clinic, entry.id, entry.updatedAt)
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
          <Button type="button" disabled={pending} onClick={reopen}>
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
      </div>
    </CenterDialog>
  )
}
