'use client'
// "Marcar recebido / pago": confirma a forma e a data antes de gravar.
import { useTranslations } from 'next-intl'
import { useActionState, useId } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { markEntryPaid } from '@/lib/finance/actions'
import { INITIAL_FINANCE_STATE, type FinanceState } from '@/lib/finance/schema'
import type { FinanceEntry } from '@/lib/finance/view'
import { methodChoices, money, useFinanceText, type MethodOption, type Money } from './shared'

export function MarkPaidPanel({
  entry,
  methods,
  today,
  money: format,
  onClose,
}: {
  entry: FinanceEntry
  methods: MethodOption[]
  today: string
  money: Money
  onClose: () => void
}) {
  const t = useTranslations('finance')
  const { message } = useFinanceText()
  const clinic = useRenderedClinic()
  const formId = useId()
  const income = entry.kind === 'income'
  const title = t(income ? 'item.confirmReceipt' : 'item.confirmPayment')
  const [state, action, pending] = useActionState<FinanceState, FormData>(async (prev, form) => {
    const result = await markEntryPaid(clinic, entry.id, prev, form)
    if (result.ok) onClose()
    return result
  }, INITIAL_FINANCE_STATE)
  const dayError = state.fieldErrors.paid_day

  return (
    <SidePanel
      open
      onClose={onClose}
      title={title}
      subtitle={`${entry.patientName ?? entry.supplierName ?? entry.description} · ${money(entry.amountCents, format)}`}
      actionLabel={title}
      actionFormId={formId}
      actionDisabled={pending}
    >
      <form
        id={formId}
        action={action}
        onSubmit={keepValues(action)}
        noValidate
        className="flex flex-col gap-4"
      >
        {state.error ? <Alert variant="danger">{message(state.error)}</Alert> : null}
        <Field>
          <FieldLabel htmlFor={`${formId}-method`}>{t('markPaid.method')}</FieldLabel>
          <NativeSelect
            id={`${formId}-method`}
            name="paid_method"
            defaultValue={entry.plannedMethod ?? ''}
          >
            <NativeSelectOption value="">{t('panel.noMethod')}</NativeSelectOption>
            {methodChoices(methods, entry.plannedMethod).map((m) => (
              <NativeSelectOption key={m.key} value={m.key}>
                {m.accepted ? m.label : t('panel.methodOff', { name: m.label })}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field data-invalid={dayError ? true : undefined}>
          <FieldLabel htmlFor={`${formId}-day`}>
            {t(income ? 'panel.receivedDay' : 'panel.paidDay')}
          </FieldLabel>
          <Input
            id={`${formId}-day`}
            name="paid_day"
            type="date"
            max={today}
            defaultValue={today}
            aria-invalid={dayError ? true : undefined}
          />
          {dayError ? <FieldError>{message(dayError)}</FieldError> : null}
        </Field>
      </form>
    </SidePanel>
  )
}
