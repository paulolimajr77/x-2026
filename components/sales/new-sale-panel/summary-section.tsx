'use client'
// O resumo da venda, no fim do painel.
import { useTranslations } from 'next-intl'
import { money, type MethodOption, type Money } from '@/components/finance/shared'
import type { PaymentMode, SaleKind, SalePayload } from '@/lib/sales/payload'

export function SummarySection({
  patientName,
  serviceName,
  sale,
  kind,
  planMonths,
  appointments,
  linked,
  mode,
  installments,
  method,
  methods,
  totalCents,
  format,
}: {
  patientName: string | null
  serviceName: string
  sale: SalePayload['sale'] | null
  kind: SaleKind
  planMonths: number
  /** Atendimentos que a venda marca agora (0 sem "Agendar agora"). */
  appointments: number
  linked: boolean
  mode: PaymentMode
  installments: number
  method: string
  methods: MethodOption[]
  totalCents: number | null
  format: Money
}) {
  const t = useTranslations('sales.panel')
  const methodLabel = (key: string, list: MethodOption[]) =>
    list.find((m) => m.key === key)?.label ?? t('noMethod')
  return (
    <section
      aria-label={t('summary')}
      data-testid="sale-summary"
      className="flex flex-col gap-1.5 rounded-lg border bg-muted p-3.5 text-sm"
    >
      <h3 className="font-bold text-ink">{t('summary')}</h3>
      <p>
        {t('summaryPatient')}: {patientName ?? '—'}
      </p>
      <p>
        {t('summaryService')}: {serviceName} ·{' '}
        {sale
          ? kind === 'package'
            ? t('summaryPackage', { count: sale.quantity })
            : t('summaryPlan', { months: sale.planMonths ?? planMonths })
          : '—'}
      </p>
      <p>
        {appointments > 0
          ? t('summaryAppointments', { count: appointments })
          : t(linked ? 'linkHint' : 'summaryNoAppointments')}
      </p>
      <p>
        {t('summaryPayment')}: {t(`modes.${mode}`)}
        {mode === 'installments' ? ` · ${t('countShortcut', { count: installments })}` : ''}
        {method ? ` · ${methodLabel(method, methods)}` : ''}
      </p>
      <p className="font-bold text-ink">
        {t('total')}: {totalCents === null ? '—' : money(totalCents, format)}
      </p>
    </section>
  )
}
