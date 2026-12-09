'use client'
import { Pencil, Plus, Wallet } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { setPaymentMethodAccepted } from '@/lib/clinic/payment-actions'
import type { PaymentMethodKey } from '@/lib/country'
import {
  PAYMENT_METHOD_GROUPS,
  groupedPaymentMethods,
  type ClinicPaymentMethod,
} from '@/lib/payment-methods'
import { PaymentMethodPanel } from './PaymentMethodPanel'
import { ReopenDaysCard } from './ReopenDaysCard'

type Panel = { method: ClinicPaymentMethod | null } | null

/**
 * Uma lista só: a chave da linha liga/desliga a forma (que não muda de lugar), depois de confirmar;
 * o lápis abre o painel com o nome. Quem não edita vê só o estado de cada forma.
 */
export function PaymentMethodsView({
  methods,
  canEdit,
  reopenDays,
  canEditReopenDays,
}: {
  methods: readonly ClinicPaymentMethod[]
  canEdit: boolean
  reopenDays: number
  canEditReopenDays: boolean
}) {
  const t = useTranslations('paymentSettings')
  const tm = useTranslations('paymentMethods')
  const tc = useTranslations('confirmations')
  // Ligar e desligar pedem confirmação.
  const [switching, setSwitching] = useState<{ key: string; name: string; on: boolean } | null>(
    null,
  )
  const clinic = useRenderedClinic()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>(null)

  const grouped = groupedPaymentMethods(methods)
  const hasPlatforms = grouped.platforms.length > 0

  function change(key: string, value: boolean) {
    // Sem desabilitar a chave: quem usa o teclado perderia o foco.
    if (pending) return
    setError(null)
    startTransition(async () => {
      const result = await setPaymentMethodAccepted(clinic, key, value)
      if (!result.ok) {
        setError(t.has(`errors.${result.error}` as never) ? result.error : 'generic')
      }
    })
  }

  function row(m: ClinicPaymentMethod) {
    const standard = m.custom ? null : (m.key as PaymentMethodKey)
    const name = m.name ?? (standard ? tm(standard) : m.key)
    return (
      <li
        key={m.key}
        data-testid={`method-${m.key}`}
        data-accepted={m.accepted}
        className="flex items-center gap-3 border-t py-3"
      >
        <span
          aria-hidden="true"
          className="flex size-9 flex-none items-center justify-center rounded-lg bg-primary-soft text-primary-ink"
        >
          <Wallet className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <p
            data-testid="method-name"
            className={`font-bold break-words ${m.accepted ? 'text-ink' : 'text-muted-foreground'}`}
          >
            {name}
          </p>
          <p className="text-xs break-words text-muted-foreground">
            {standard ? t(`hints.${standard}`) : t('customHint')}
          </p>
          <p data-testid="method-status" className="text-xs font-bold text-muted-foreground">
            {m.accepted ? t('on') : t('off')}
          </p>
        </div>
        {canEdit ? (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('edit', { name })}
              onClick={() => setPanel({ method: m })}
            >
              <Pencil aria-hidden="true" />
            </Button>
            <Switch
              checked={m.accepted}
              aria-busy={pending}
              aria-label={t('toggle', { name })}
              onCheckedChange={(value) => setSwitching({ key: m.key, name, on: value })}
            />
          </>
        ) : null}
      </li>
    )
  }

  return (
    <>
      {switching ? (
        <ConfirmDialog
          testId="method-confirm"
          title={tc(switching.on ? 'paymentEnable.title' : 'paymentOff.title')}
          description={tc(switching.on ? 'paymentEnable.text' : 'paymentOff.text', {
            name: switching.name,
          })}
          confirmLabel={tc(switching.on ? 'paymentEnable.yes' : 'paymentOff.yes')}
          pending={pending}
          onClose={() => setSwitching(null)}
          onConfirm={() => {
            change(switching.key, switching.on)
            setSwitching(null)
          }}
        />
      ) : null}
      <SettingsHeader
        title={t('title')}
        subtitle={<span data-testid="payment-notice">{t('notice')}</span>}
        actions={
          canEdit ? (
            <Button
              type="button"
              data-testid="payment-new"
              onClick={() => setPanel({ method: null })}
            >
              <Plus aria-hidden="true" />
              {t('new')}
            </Button>
          ) : null
        }
      />
      <div className="flex flex-col gap-4">
        {!canEdit ? <p className="text-muted-foreground">{t('readOnly')}</p> : null}
        {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
        <Card
          data-testid="payment-list"
          role="region"
          aria-labelledby="payment-list-title"
          className="min-w-0"
        >
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="payment-list-title" className="text-[1.1em] font-semibold">
                {t('listTitle')}
              </h2>
              <Badge variant="brand" data-testid="counter-accepted">
                {t('counter', {
                  accepted: methods.filter((m) => m.accepted).length,
                  total: methods.length,
                })}
              </Badge>
            </div>
            {PAYMENT_METHOD_GROUPS.filter((g) => g === 'means' || hasPlatforms).map((group) => (
              <div key={group} data-testid={`group-${group}`}>
                {hasPlatforms ? (
                  <h3 className="border-t pt-3 pb-1 text-sm font-bold text-muted-foreground">
                    {t(`groups.${group}`)}
                  </h3>
                ) : null}
                <ul>{grouped[group].map(row)}</ul>
              </div>
            ))}
          </CardContent>
        </Card>
        <ReopenDaysCard days={reopenDays} canEdit={canEditReopenDays} />
      </div>
      {panel ? (
        <PaymentMethodPanel
          key={panel.method?.key ?? 'new'}
          method={panel.method}
          onClose={() => setPanel(null)}
        />
      ) : null}
    </>
  )
}
