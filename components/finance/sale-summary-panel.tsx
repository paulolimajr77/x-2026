'use client'
// "Ver venda": resumo só de leitura da venda que gerou o lançamento. As parcelas vêm sem valor
// para quem não vê o financeiro (o banco decide; aqui só se mostra o que veio).
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { getSaleSummary, type SaleSummaryResult } from '@/lib/finance/actions'
import { fullDay, money, useFinanceText, type Money } from './shared'

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-semibold break-words text-ink">{value}</dd>
    </div>
  )
}

export function SaleSummaryPanel({
  saleId,
  money: format,
  onClose,
}: {
  saleId: string
  money: Money
  onClose: () => void
}) {
  const t = useTranslations('finance')
  const { message } = useFinanceText()
  const clinic = useRenderedClinic()
  const [result, setResult] = useState<SaleSummaryResult | null>(null)

  useEffect(() => {
    let current = true
    void getSaleSummary(clinic, saleId).then((next) => {
      if (current) setResult(next)
    })
    return () => {
      current = false
    }
  }, [clinic, saleId])

  const sale = result?.ok ? result.sale : null
  return (
    <SidePanel open onClose={onClose} title={t('sale.title')} subtitle={sale?.service_name}>
      <div className="flex flex-col gap-5" data-testid="sale-summary">
        {result === null ? <p className="text-muted-foreground">{t('sale.loading')}</p> : null}
        {result && !result.ok ? <Alert variant="danger">{message(result.error)}</Alert> : null}
        {sale ? (
          <>
            {sale.cancelled_at ? (
              <Alert variant="danger">
                {t('sale.cancelled', {
                  date: fullDay(sale.cancelled_at.slice(0, 10), format.locale),
                })}
              </Alert>
            ) : null}
            <dl className="flex flex-col gap-2 text-sm">
              <Row label={t('sale.patient')} value={sale.patient_name ?? '—'} />
              <Row label={t('sale.service')} value={sale.service_name} />
              <Row label={t('sale.kind')} value={t(`sale.kinds.${sale.kind}`)} />
              <Row label={t('sale.quantity')} value={String(sale.quantity)} />
              <Row
                label={t('sale.total')}
                value={sale.total_cents === null ? '—' : money(sale.total_cents, format)}
              />
              <Row
                label={t('sale.paymentMode')}
                value={t(`sale.paymentModes.${sale.payment_mode}`)}
              />
              <Row label={t('sale.soldOn')} value={fullDay(sale.sold_on, format.locale)} />
            </dl>
            <section aria-label={t('sale.balanceTitle')} className="flex flex-col gap-2">
              <h3 className="text-xs font-bold text-muted-foreground uppercase">
                {t('sale.balanceTitle')}
              </h3>
              <dl className="flex flex-col gap-2 text-sm">
                <Row label={t('sale.consumed')} value={String(sale.balance.consumed)} />
                <Row label={t('sale.scheduled')} value={String(sale.balance.scheduled)} />
                <Row label={t('sale.remaining')} value={String(sale.balance.remaining)} />
                <Row label={t('sale.unscheduled')} value={String(sale.balance.unscheduled)} />
              </dl>
            </section>
            {sale.installments.length > 0 ? (
              <section aria-label={t('sale.installmentsTitle')} className="flex flex-col gap-2">
                <h3 className="text-xs font-bold text-muted-foreground uppercase">
                  {t('sale.installmentsTitle')}
                </h3>
                <ul className="flex flex-col gap-2 text-sm">
                  {sale.installments.map((i, index) => (
                    <li
                      // Lançamento sem número de parcela vem como 1: o número sozinho pode repetir.
                      key={`${i.n}-${index}`}
                      className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 rounded-lg border p-2.5"
                    >
                      <span>
                        {t('sale.installment', { n: i.n, count: i.count })} ·{' '}
                        {t(`sale.states.${i.state}`)}
                        {i.due_date
                          ? ` · ${t('sale.installmentDue', { date: fullDay(i.due_date, format.locale) })}`
                          : ''}
                      </span>
                      {i.amount_cents !== undefined ? (
                        <span className="font-semibold text-ink">
                          {money(i.amount_cents, format)}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </SidePanel>
  )
}
