'use client'
// "Trocar profissional" do pacote preso (tarefa 1.10d): a janela de confirmação do projeto com o
// novo profissional, o valor sugerido (editável, só para quem vê os valores), a justificativa
// obrigatória e o efeito (atendimentos futuros que mudam e o que passa a faltar pagar). O banco
// confere tudo de novo (permissão, versão, recebido) e grava o ajuste com o autor.
import { useTranslations } from 'next-intl'
import { useId, useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { money, type Money } from '@/components/finance/shared'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { centsToInput, parseMoneyInput } from '@/lib/money'
import { suggestedChangeTotal } from '@/lib/sales/adjust'
import { changeSaleProfessional, type SaleProfessionalChange } from '@/lib/sales/list-actions'

export function ChangeProfessionalDialog({
  saleId,
  updatedAt,
  currentName,
  change,
  futureCount,
  openCents,
  format,
  onClose,
  onChanged,
}: {
  saleId: string
  updatedAt: string
  currentName: string
  change: SaleProfessionalChange
  /** Atendimentos futuros ainda Agendados da venda (passam para o novo profissional). */
  futureCount: number
  /** O que falta pagar hoje (nulo sem ver os valores). */
  openCents: number | null
  format: Money
  onClose: () => void
  onChanged: () => void
}) {
  const t = useTranslations('sales.changeProfessional')
  const te = useTranslations('sales.errors')
  const clinic = useRenderedClinic()
  const id = useId()
  const [professionalId, setProfessionalId] = useState(change.professionals[0]?.id ?? '')
  const [totalEdit, setTotalEdit] = useState<{ for: string; text: string } | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const professional = change.professionals.find((p) => p.id === professionalId) ?? null
  // Sem referência (venda sem pack e profissional sem preço próprio) não há valor sugerido (1.33).
  const suggested =
    change.totalCents !== null
      ? suggestedChangeTotal({
          currentTotalCents: change.totalCents,
          quantity: change.quantity,
          remaining: change.remaining,
          newPackTotalCents: change.packTotals[professionalId] ?? null,
          receivedCents: change.receivedCents ?? 0,
        })
      : null
  const totalText =
    totalEdit?.for === professionalId
      ? totalEdit.text
      : suggested !== null
        ? centsToInput(suggested)
        : ''
  const noReference = change.canChangeTotal && suggested === null
  const totalCents = change.canChangeTotal ? parseMoneyInput(totalText, format.locale) : null
  const newOpen =
    totalCents !== null && change.receivedCents !== null ? totalCents - change.receivedCents : null

  const errorText = (code: string) => (te.has(code as never) ? te(code as never) : te('generic'))

  const confirm = () => {
    setError(null)
    if (!professional) return setError(errorText('professionalNotInService'))
    const trimmed = reason.trim()
    if (trimmed.length < 5 || trimmed.length > 200) return setError(errorText('reasonRequired'))
    if (change.canChangeTotal && (totalCents === null || totalCents <= 0)) {
      return setError(errorText('invalidTotal'))
    }
    startTransition(async () => {
      const result = await changeSaleProfessional(clinic, saleId, {
        professionalId,
        totalCents: change.canChangeTotal && totalCents !== change.totalCents ? totalCents : null,
        reason: trimmed,
        expectedUpdatedAt: updatedAt,
      })
      if (result.ok) onChanged()
      else setError(errorText(result.error ?? 'generic'))
    })
  }

  return (
    <ConfirmDialog
      testId="change-professional-dialog"
      title={t('title')}
      confirmLabel={t('confirm')}
      pending={pending}
      confirmDisabled={change.canChangeTotal && (totalCents === null || totalCents <= 0)}
      error={error}
      onConfirm={confirm}
      onClose={onClose}
      description={<span className="break-words">{t('text', { name: currentName })}</span>}
    >
      <div className="flex flex-col gap-3 text-left">
        <label className="flex flex-col gap-1.5 text-sm font-semibold" htmlFor={`${id}-to`}>
          {t('to')}
          <NativeSelect
            id={`${id}-to`}
            value={professionalId}
            onChange={(e) => setProfessionalId(e.target.value)}
          >
            {change.professionals.map((p) => (
              <NativeSelectOption key={p.id} value={p.id}>
                {p.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        {change.canChangeTotal ? (
          <div className="flex flex-col gap-1.5">
            <label className="flex flex-col gap-1.5 text-sm font-semibold" htmlFor={`${id}-total`}>
              {t('total')}
              <Input
                id={`${id}-total`}
                inputMode="decimal"
                aria-describedby={`${id}-total-hint`}
                value={totalText}
                onChange={(e) => setTotalEdit({ for: professionalId, text: e.target.value })}
              />
            </label>
            {/* A dica fica fora do rótulo: dentro dele viraria parte do nome do campo. */}
            <span id={`${id}-total-hint`} className="text-xs text-muted-foreground">
              {noReference ? t('noReference') : t('totalHint')}
            </span>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">{t('keepsTotal')}</span>
        )}
        <label className="flex flex-col gap-1.5 text-sm font-semibold" htmlFor={`${id}-reason`}>
          {t('reason')}
          <Textarea
            id={`${id}-reason`}
            name="reason"
            maxLength={200}
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('reasonPlaceholder')}
          />
        </label>
        <span className="flex flex-col gap-1 rounded-lg border bg-muted p-2.5 text-xs">
          <span data-testid="change-effect-appointments">
            {professional
              ? t('effectAppointments', { count: futureCount, name: professional.name })
              : null}
          </span>
          {openCents !== null && newOpen !== null && newOpen !== openCents ? (
            <span data-testid="change-effect-open">
              {t('effectOpen', {
                from: money(openCents, format),
                to: money(Math.max(newOpen, 0), format),
              })}
            </span>
          ) : null}
        </span>
      </div>
    </ConfirmDialog>
  )
}
