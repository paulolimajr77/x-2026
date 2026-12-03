'use client'
import { Wallet } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { setPaymentMethodAccepted } from '@/lib/clinic/payment-actions'
import type { PaymentMethodKey } from '@/lib/country'
import { PAYMENT_METHOD_GROUPS, groupedPaymentMethods } from '@/lib/payment-methods'

/**
 * Duas colunas: Aceitos e Não aceitos. Onde o país tem convênios e plataformas, cada coluna
 * separa os dois grupos. Remover/Aceitar grava na hora (a página se atualiza).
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
  const clinic = useRenderedClinic()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const acceptedSet = new Set<string>(accepted)
  const refused = all.filter((m) => !acceptedSet.has(m))
  const hasPlatforms = groupedPaymentMethods(all).platforms.length > 0

  function change(key: PaymentMethodKey, value: boolean) {
    setError(null)
    startTransition(async () => {
      const result = await setPaymentMethodAccepted(clinic, key, value)
      if (!result.ok) {
        setError(t.has(`errors.${result.error}` as never) ? result.error : 'generic')
      }
    })
  }

  function column(kind: 'accepted' | 'refused', methods: readonly PaymentMethodKey[]) {
    const grouped = groupedPaymentMethods(methods)
    return (
      <Card
        data-testid={`column-${kind}`}
        role="region"
        aria-labelledby={`col-${kind}`}
        className="min-w-0"
      >
        <CardContent className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id={`col-${kind}`} className="text-[1.1em] font-semibold">
              {kind === 'accepted' ? t('acceptedTitle') : t('notAcceptedTitle')}
            </h2>
            <Badge variant="brand" data-testid={`counter-${kind}`}>
              {kind === 'accepted'
                ? t('counter', { accepted: methods.length, total: all.length })
                : methods.length}
            </Badge>
          </div>
          {PAYMENT_METHOD_GROUPS.filter((g) => g === 'means' || hasPlatforms).map((group) => {
            const items = grouped[group]
            return (
              <div key={group} data-testid={`group-${kind}-${group}`}>
                {hasPlatforms ? (
                  <h3 className="border-t pt-3 pb-1 text-sm font-bold text-muted-foreground">
                    {t(`groups.${group}`)}
                  </h3>
                ) : null}
                {items.length === 0 ? (
                  <p className="border-t py-3 text-muted-foreground">
                    {kind === 'refused'
                      ? group === 'means'
                        ? t('emptyMeans')
                        : t('emptyPlatforms')
                      : t('emptyAccepted')}
                  </p>
                ) : (
                  <ul>
                    {items.map((m) => (
                      <li
                        key={m}
                        data-testid={`method-${m}`}
                        className="flex items-center gap-3 border-t py-3"
                      >
                        <span
                          aria-hidden="true"
                          className="flex size-9 flex-none items-center justify-center rounded-lg bg-primary-soft text-primary-ink"
                        >
                          <Wallet className="size-[18px]" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="font-bold break-words text-ink">{tm(m)}</p>
                          <p className="text-xs break-words text-muted-foreground">
                            {t(`hints.${m}`)}
                          </p>
                        </div>
                        {canEdit ? (
                          <Button
                            type="button"
                            variant={kind === 'accepted' ? 'outline' : 'default'}
                            disabled={pending}
                            onClick={() => change(m, kind === 'refused')}
                            aria-label={`${kind === 'accepted' ? t('remove') : t('accept')}: ${tm(m)}`}
                          >
                            {kind === 'accepted' ? t('remove') : t('accept')}
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {!canEdit ? <p className="text-muted-foreground">{t('readOnly')}</p> : null}
      {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
      <div className="grid items-start gap-4 desk:grid-cols-2">
        {column('accepted', accepted)}
        {column('refused', refused)}
      </div>
    </div>
  )
}
