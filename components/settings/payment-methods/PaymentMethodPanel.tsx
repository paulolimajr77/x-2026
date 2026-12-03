'use client'
import { useTranslations } from 'next-intl'
import { startTransition, useActionState, useId } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  createPaymentMethod,
  renamePaymentMethod,
  type PaymentMethodResult,
} from '@/lib/clinic/payment-actions'
import type { PaymentMethodKey } from '@/lib/country'
import { PAYMENT_METHOD_NAME_MAX, type ClinicPaymentMethod } from '@/lib/payment-methods'

const NAME_ERRORS = ['duplicate_name', 'invalid_name']

/**
 * Painel "Nova forma de pagamento" (method = null) e do lápis da linha. Numa forma do país com
 * nome próprio há o botão que repõe o nome padrão. Recusa mantém o que foi digitado.
 */
export function PaymentMethodPanel({
  method,
  onClose,
}: {
  method: ClinicPaymentMethod | null
  onClose: () => void
}) {
  const t = useTranslations('paymentSettings')
  const tm = useTranslations('paymentMethods')
  const clinic = useRenderedClinic()
  const formId = useId()
  const standard = method && !method.custom ? tm(method.key as PaymentMethodKey) : null

  // form = null: repor o nome padrão.
  const [state, dispatch, pending] = useActionState<PaymentMethodResult | null, FormData | null>(
    async (_, form) => {
      const name = form === null ? null : String(form.get('name') ?? '')
      const result = method
        ? await renamePaymentMethod(clinic, method.key, name)
        : await createPaymentMethod(clinic, name ?? '')
      if (result.ok) onClose()
      return result
    },
    null,
  )

  const error = state && !state.ok ? state.error : null
  const message = error
    ? t.has(`errors.${error}` as never)
      ? t(`errors.${error}` as never)
      : t('errors.generic')
    : null
  const nameError = error && NAME_ERRORS.includes(error) ? message : null

  return (
    <SidePanel
      open
      onClose={onClose}
      title={method ? t('panel.editTitle') : t('panel.newTitle')}
      actionLabel={pending ? t('panel.saving') : t('panel.save')}
      actionFormId={formId}
      actionDisabled={pending}
    >
      <form
        id={formId}
        action={dispatch}
        onSubmit={keepValues(dispatch)}
        noValidate
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${formId}-name`}>{t('panel.name')}</Label>
          <Input
            id={`${formId}-name`}
            name="name"
            type="text"
            required
            maxLength={PAYMENT_METHOD_NAME_MAX}
            defaultValue={method ? (method.name ?? standard ?? '') : ''}
            placeholder={t('panel.namePlaceholder')}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? `${formId}-name-error` : undefined}
          />
          {nameError ? (
            <p id={`${formId}-name-error`} role="alert" className="text-xs text-destructive">
              {nameError}
            </p>
          ) : null}
          {standard ? (
            <p className="text-xs break-words text-muted-foreground">
              {t('panel.standardName', { name: standard })}
            </p>
          ) : null}
        </div>
        {standard && method?.name ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            className="self-start"
            onClick={() => startTransition(() => dispatch(null))}
          >
            {t('panel.reset')}
          </Button>
        ) : null}
        {message && !nameError ? <Alert variant="danger">{message}</Alert> : null}
      </form>
    </SidePanel>
  )
}
