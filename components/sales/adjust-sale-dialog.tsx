'use client'
// Editar o total ou as sessões da venda pelo painel (tarefa 1.29; decisão do dono de 07/12): a
// janela de confirmação do projeto com o valor novo, o efeito, a justificativa obrigatória e
// "Cancelar". Só para quem edita venda (o total, só para quem também vê os valores). O banco
// (public.adjust_sale) confere tudo de novo e grava o ajuste com o autor; o recebido não muda.
import { useTranslations } from 'next-intl'
import { useId, useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { money, type Money } from '@/components/finance/shared'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { centsToInput, parseMoneyInput } from '@/lib/money'
import { adjustSale } from '@/lib/sales/list-actions'

export function AdjustSaleDialog({
  saleId,
  updatedAt,
  field,
  totalCents,
  receivedCents,
  quantity,
  minQuantity,
  format,
  onClose,
  onSaved,
}: {
  saleId: string
  updatedAt: string
  field: 'total' | 'quantity'
  /** Total de agora (nulo sem ver os valores: só as sessões se editam). */
  totalCents: number | null
  receivedCents: number | null
  quantity: number
  /** Sessões já usadas ou agendadas: o mínimo aceito. */
  minQuantity: number
  format: Money
  onClose: () => void
  onSaved: () => void
}) {
  const t = useTranslations('sales.adjust')
  const te = useTranslations('sales.errors')
  const clinic = useRenderedClinic()
  const id = useId()
  const [text, setText] = useState(() =>
    field === 'total' ? (totalCents !== null ? centsToInput(totalCents) : '') : String(quantity),
  )
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const newTotal = field === 'total' ? parseMoneyInput(text, format.locale) : null
  const newQuantity = field === 'quantity' && /^\d{1,3}$/.test(text.trim()) ? Number(text) : null
  const errorText = (code: string) => (te.has(code as never) ? te(code as never) : te('generic'))

  const confirm = () => {
    setError(null)
    const trimmed = reason.trim()
    if (field === 'total' && (newTotal === null || newTotal <= 0)) {
      return setError(errorText('invalidTotal'))
    }
    if (field === 'quantity' && (newQuantity === null || newQuantity <= 0)) {
      return setError(errorText('invalidQuantity'))
    }
    if (field === 'quantity' && newQuantity! < minQuantity) {
      return setError(errorText('quantityBelowUsed'))
    }
    if (trimmed.length < 5 || trimmed.length > 200) return setError(errorText('reasonRequired'))
    startTransition(async () => {
      const result = await adjustSale(clinic, saleId, {
        totalCents: field === 'total' ? newTotal : null,
        quantity: field === 'quantity' ? newQuantity : null,
        reason: trimmed,
        expectedUpdatedAt: updatedAt,
      })
      if (result.ok) onSaved()
      else setError(errorText(result.error ?? 'generic'))
    })
  }

  const effect =
    field === 'total'
      ? newTotal !== null && totalCents !== null && receivedCents !== null && newTotal > 0
        ? t('effectOpen', {
            from: money(Math.max(totalCents - receivedCents, 0), format),
            to: money(Math.max(newTotal - receivedCents, 0), format),
          })
        : null
      : newQuantity !== null && newQuantity !== quantity
        ? t('effectQuantity', { from: quantity, to: newQuantity })
        : null

  return (
    <ConfirmDialog
      testId="adjust-sale-dialog"
      title={t(field === 'total' ? 'titleTotal' : 'titleQuantity')}
      confirmLabel={t('confirm')}
      pending={pending}
      error={error}
      onConfirm={confirm}
      onClose={onClose}
      description={t(field === 'total' ? 'textTotal' : 'textQuantity')}
    >
      <div className="flex flex-col gap-3 text-left">
        <div className="flex flex-col gap-1.5">
          <label className="flex flex-col gap-1.5 text-sm font-semibold" htmlFor={`${id}-value`}>
            {t(field === 'total' ? 'total' : 'quantity')}
            <Input
              id={`${id}-value`}
              inputMode={field === 'total' ? 'decimal' : 'numeric'}
              aria-describedby={field === 'quantity' ? `${id}-min` : undefined}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          {field === 'quantity' ? (
            <span id={`${id}-min`} className="text-xs text-muted-foreground">
              {t('minQuantity', { count: minQuantity })}
            </span>
          ) : null}
        </div>
        <label className="flex flex-col gap-1.5 text-sm font-semibold" htmlFor={`${id}-reason`}>
          {t('reason')}
          <Textarea
            id={`${id}-reason`}
            maxLength={200}
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('reasonPlaceholder')}
          />
        </label>
        {effect ? (
          <p className="rounded-lg border bg-muted p-2.5 text-xs" data-testid="adjust-effect">
            {effect}
          </p>
        ) : null}
      </div>
    </ConfirmDialog>
  )
}
