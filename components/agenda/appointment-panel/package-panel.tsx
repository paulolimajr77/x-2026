'use client'
// "Usar em um pacote" (doc 12 §29b): antes de confirmar, a tela mostra o que muda no saldo E na
// cobrança. "Vender um pacote novo" abre a Nova venda com o paciente e o serviço do atendimento,
// que vira a 1ª sessão na mesma gravação.
import { useTranslations } from 'next-intl'
import { useEffect, useId, useState, useTransition } from 'react'
import { money } from '@/components/finance/shared'
import { SidePanel } from '@/components/layout/SidePanel'
import { NewSalePanel } from '@/components/sales/new-sale-panel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  getAppointmentSaleOptions,
  moveAppointmentToSale,
  type PackageOption,
} from '@/lib/agenda/sale-link-actions'
import type { AppointmentDetail } from '@/lib/agenda/detail'
import { packageImpact } from '@/lib/agenda/package-impact'
import { getSaleOptionsForAppointment } from '@/lib/sales/actions'
import type { SaleOptions } from '@/lib/sales/read'
import { cn } from '@/lib/utils'
import { dayText, usePanelError } from './shared'

const NEW = 'new'
const ROWS = ['remaining', 'scheduled', 'unscheduled'] as const

function Choice({
  value,
  selected,
  title,
  badge,
  hint,
}: {
  value: string
  selected: boolean
  title: string
  badge?: string
  hint?: string
}) {
  const id = useId()
  return (
    <label
      className={cn(
        'flex min-h-11 min-w-0 cursor-pointer items-start gap-3 rounded-lg border bg-card p-3',
        selected && 'border-brand bg-primary-soft',
      )}
    >
      <RadioGroupItem value={value} className="mt-0.5" aria-labelledby={id} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <strong id={id} className="break-words text-ink">
            {title}
          </strong>
          {badge ? <Badge>{badge}</Badge> : null}
        </span>
        {hint ? <span className="text-sm text-muted-foreground">{hint}</span> : null}
      </span>
    </label>
  )
}

function Impact({ detail, sale }: { detail: AppointmentDetail; sale: PackageOption }) {
  const t = useTranslations('agenda.panel.package')
  const tp = useTranslations('agenda.panel')
  const tc = useTranslations('agenda.charge')
  const { before, after } = packageImpact(
    {
      remaining: sale.remaining,
      scheduled: sale.remaining - sale.unscheduled,
      unscheduled: sale.unscheduled,
    },
    detail.status,
  )
  const unit = sale.unitPriceCents === null ? null : money(sale.unitPriceCents, detail.money)
  const next =
    sale.paymentMode === 'per_session'
      ? unit
        ? t('perSessionUnit', { amount: unit })
        : t('perSession')
      : detail.chargeStatus
        ? unit
          ? t('removedUnit', { amount: unit })
          : t('removed')
        : t('nothing')
  const current = detail.chargeStatus
    ? [
        tc(detail.chargeKind),
        detail.priceCents !== null ? money(detail.priceCents, detail.money) : null,
        tp(detail.chargeStatus),
      ]
        .filter(Boolean)
        .join(' · ')
    : t('noCharge')

  return (
    <>
      <table className="w-full table-fixed text-sm" data-testid="package-impact">
        <caption className="mb-2 text-left font-bold text-ink">{t('impact')}</caption>
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <td />
            <th scope="col" className="py-1.5 font-bold">
              {t('before')}
            </th>
            <th scope="col" className="py-1.5 font-bold">
              {t('after')}
            </th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => (
            <tr key={row} className="border-b" data-row={row}>
              <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                {t(row)}
              </th>
              {[before, after].map((balance, i) => (
                <td key={i} className="py-1.5 text-ink">
                  {row === 'remaining'
                    ? t('ofTotal', { value: balance[row], total: sale.quantity })
                    : balance[row]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <section className="flex flex-col gap-1 text-sm" data-testid="package-charge">
        <h3 className="font-bold text-ink">{t('chargeTitle')}</h3>
        <p>
          <span className="text-muted-foreground">{t('current')}: </span>
          {current}
        </p>
        <p>
          <span className="text-muted-foreground">{t('then')}: </span>
          {next}
        </p>
      </section>
    </>
  )
}

export function PackagePanel({
  detail,
  onClose,
}: {
  detail: AppointmentDetail
  onClose: () => void
}) {
  const t = useTranslations('agenda.panel.package')
  const tSale = useTranslations('sales.panel')
  const clinic = useRenderedClinic()
  const errorText = usePanelError()
  const formId = useId()
  const [loaded, setLoaded] = useState<{ options: PackageOption[]; error: string | null } | null>(
    null,
  )
  const [picked, setPicked] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [selling, setSelling] = useState<SaleOptions | null>(null)
  const [pending, startSaving] = useTransition()

  useEffect(() => {
    let stale = false
    const load = async () => {
      let next: { options: PackageOption[]; error: string | null }
      try {
        const result = await getAppointmentSaleOptions(clinic, detail.id)
        next = { options: result.options, error: result.error }
      } catch {
        next = { options: [], error: 'generic' }
      }
      if (!stale) setLoaded(next)
    }
    void load()
    return () => {
      stale = true
    }
  }, [clinic, detail.id])

  const sale = loaded?.options.find((o) => o.saleId === picked) ?? null

  const submit = () => {
    setError(null)
    startSaving(async () => {
      try {
        if (picked === NEW) {
          const result = await getSaleOptionsForAppointment(clinic)
          if (!result.options) return setError(errorText(result.error))
          const service = result.options.services.find((s) => s.id === detail.service.id)
          if (!service?.sellsPackage) return setError(tSale('linkNotSold'))
          setSelling(result.options)
          return
        }
        const result = await moveAppointmentToSale(clinic, detail.id, picked, detail.updatedAt)
        if (result.ok) onClose()
        else setError(errorText(result.error))
      } catch {
        setError(errorText('generic'))
      }
    })
  }

  if (selling) {
    return (
      <NewSalePanel
        options={selling}
        patient={{
          id: detail.patient.id,
          full_name: detail.patient.name,
          preferred_name: detail.patient.preferredName,
          phone_last4: null,
        }}
        link={{
          appointmentId: detail.id,
          serviceId: detail.service.id,
          seenUpdatedAt: detail.updatedAt,
        }}
        onRegistered={() => {}}
        onClose={onClose}
      />
    )
  }

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('title')}
      subtitle={t('subtitle', {
        service: detail.service.name,
        date: dayText(detail),
        time: detail.time,
        patient: detail.patient.name,
      })}
      actionLabel={t(picked === NEW ? 'sell' : 'submit')}
      actionFormId={formId}
      actionDisabled={pending || (!sale && picked !== NEW)}
    >
      <form
        id={formId}
        noValidate
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        {error ? <Alert variant="danger">{error}</Alert> : null}
        <p className="text-sm">{t('intro', { service: detail.service.name })}</p>
        {!loaded ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t('loading')}
          </p>
        ) : (
          <>
            {loaded.error ? <Alert variant="danger">{errorText(loaded.error)}</Alert> : null}
            {loaded.options.length === 0 && !loaded.error ? (
              <p className="text-sm text-muted-foreground">{t('empty')}</p>
            ) : null}
            <RadioGroup value={picked} onValueChange={setPicked} aria-label={t('choose')}>
              {loaded.options.map((o) => (
                <Choice
                  key={o.saleId}
                  value={o.saleId}
                  selected={picked === o.saleId}
                  title={t('option', {
                    kind: o.kind,
                    remaining: o.remaining,
                    quantity: o.quantity,
                  })}
                  badge={t('available')}
                />
              ))}
              {detail.can.sellPackage ? (
                <Choice
                  value={NEW}
                  selected={picked === NEW}
                  title={t('new')}
                  hint={t('newHint')}
                />
              ) : null}
            </RadioGroup>
          </>
        )}
        {sale ? <Impact detail={detail} sale={sale} /> : null}
      </form>
    </SidePanel>
  )
}
