'use client'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { setPaymentMethodAccepted } from '@/lib/clinic/payment-actions'
import type { PaymentMethodKey } from '@/lib/country'
import { PAYMENT_METHOD_GROUPS, groupedPaymentMethods } from '@/lib/payment-methods'

/**
 * Duas colunas: Aceitos e Não aceitos, cada uma com os grupos "Meios de pagamento" e
 * "Convênios e plataformas". Remover/Aceitar grava na hora (a página se atualiza).
 */
export function PaymentMethodsView({
  all,
  accepted,
  canEdit,
}: {
  all: readonly PaymentMethodKey[]
  accepted: readonly PaymentMethodKey[]
  canEdit: boolean
}) {
  const t = useTranslations('paymentSettings')
  const tm = useTranslations('paymentMethods')
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const acceptedSet = new Set<string>(accepted)
  const refused = all.filter((m) => !acceptedSet.has(m))
  const hasPlatforms = groupedPaymentMethods(all).platforms.length > 0

  function change(key: PaymentMethodKey, value: boolean) {
    setError(null)
    startTransition(async () => {
      const result = await setPaymentMethodAccepted(key, value)
      if (!result.ok) {
        setError(t.has(`errors.${result.error}` as never) ? result.error : 'generic')
      }
    })
  }

  function column(kind: 'accepted' | 'refused', methods: readonly PaymentMethodKey[]) {
    const grouped = groupedPaymentMethods(methods)
    return (
      <section
        data-testid={`column-${kind}`}
        aria-labelledby={`col-${kind}`}
        className="rounded-lg border bg-card p-4"
      >
        <h2 id={`col-${kind}`} className="text-base font-semibold text-ink">
          {kind === 'accepted' ? t('acceptedTitle') : t('notAcceptedTitle')}{' '}
          <span data-testid={`counter-${kind}`} className="font-normal text-muted-foreground">
            {kind === 'accepted'
              ? `(${t('counter', { accepted: methods.length, total: all.length })})`
              : `(${methods.length})`}
          </span>
        </h2>
        {PAYMENT_METHOD_GROUPS.filter((g) => g === 'means' || hasPlatforms).map((group) => {
          const items = grouped[group]
          return (
            <div key={group} data-testid={`group-${kind}-${group}`} className="mt-4">
              <h3 className="text-sm font-medium text-muted-foreground">{t(`groups.${group}`)}</h3>
              {items.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  {kind === 'refused'
                    ? group === 'means'
                      ? t('emptyMeans')
                      : t('emptyPlatforms')
                    : t('emptyAccepted')}
                </p>
              ) : (
                <ul className="mt-2 divide-y rounded-md border">
                  {items.map((m) => (
                    <li
                      key={m}
                      data-testid={`method-${m}`}
                      className="flex items-center justify-between gap-3 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">{tm(m)}</p>
                        <p className="text-xs text-muted-foreground">{t(`hints.${m}`)}</p>
                      </div>
                      {canEdit ? (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => change(m, kind === 'refused')}
                          aria-label={`${kind === 'accepted' ? t('remove') : t('accept')}: ${tm(m)}`}
                          className="rounded-md border px-3 py-1 text-sm hover:bg-accent disabled:opacity-50"
                        >
                          {kind === 'accepted' ? t('remove') : t('accept')}
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )
        })}
      </section>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <p
        data-testid="payment-notice"
        className="rounded-md border bg-card px-3 py-2 text-sm text-muted-foreground"
      >
        {t('notice')}
      </p>
      {!canEdit ? <p className="text-sm text-muted-foreground">{t('readOnly')}</p> : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${error}` as never)}
        </p>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        {column('accepted', accepted)}
        {column('refused', refused)}
      </div>
    </div>
  )
}
