'use client'
// Cartões-filtro e seletor de mês da lista de vendas. Cada cartão é um link que preserva busca e
// tipo; os cartões de dinheiro mostram "—" para quem não tem sales.finance_view.
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { money, type Money } from '@/components/finance/shared'
import {
  canShiftMonth,
  salesHref,
  shiftMonth,
  type SalesCard,
  type SalesParams,
} from '@/lib/sales/list-view'

export type SalesSummary = {
  soldCents: number | null
  soldCount: number
  openCents: number | null
  paidCount: number
  paidCents: number | null
  unscheduledSessions: number
}

export const monthTitle = (month: string, locale: Money['locale']) =>
  new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  )

const CARDS: readonly SalesCard[] = ['sold', 'open', 'paid', 'unscheduled']

export function SummaryCards({
  state,
  today,
  summary,
  showMoney,
  format,
}: {
  state: SalesParams
  today: string
  summary: SalesSummary
  showMoney: boolean
  format: Money
}) {
  const t = useTranslations('sales.list')
  const hidden = t('cards.hidden')
  const value = (cents: number | null) => (showMoney ? money(cents ?? 0, format) : hidden)

  const content: Record<SalesCard, { value: string; note: string | null }> = {
    sold: {
      value: value(summary.soldCents),
      note: t('cards.salesCount', { count: summary.soldCount }),
    },
    open: { value: value(summary.openCents), note: null },
    paid: {
      value: String(summary.paidCount),
      note: showMoney ? money(summary.paidCents ?? 0, format) : hidden,
    },
    unscheduled: {
      value: String(summary.unscheduledSessions),
      note: t('cards.unscheduledCount', { count: summary.unscheduledSessions }),
    },
  }

  return (
    <div className="mb-[18px] flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2.5">
        {canShiftMonth(state.month, -1) ? (
          <Link
            href={salesHref({ ...state, month: shiftMonth(state.month, -1) })}
            aria-label={t('month.previous')}
            className="inline-flex size-11 items-center justify-center rounded-lg border bg-card hover:bg-muted focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
          >
            <ChevronLeftIcon aria-hidden="true" />
          </Link>
        ) : (
          <span
            aria-hidden="true"
            className="inline-flex size-11 items-center justify-center rounded-lg border bg-card opacity-40"
          >
            <ChevronLeftIcon aria-hidden="true" />
          </span>
        )}
        <h2
          className="min-w-40 text-center text-[1.1em] font-semibold first-letter:uppercase"
          data-testid="sales-month"
          aria-live="polite"
        >
          {monthTitle(state.month, format.locale)}
        </h2>
        {canShiftMonth(state.month, 1) ? (
          <Link
            href={salesHref({ ...state, month: shiftMonth(state.month, 1) })}
            aria-label={t('month.next')}
            className="inline-flex size-11 items-center justify-center rounded-lg border bg-card hover:bg-muted focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
          >
            <ChevronRightIcon aria-hidden="true" />
          </Link>
        ) : (
          <span
            aria-hidden="true"
            className="inline-flex size-11 items-center justify-center rounded-lg border bg-card opacity-40"
          >
            <ChevronRightIcon aria-hidden="true" />
          </span>
        )}
        {state.month === today.slice(0, 7) ? null : (
          <Link
            href={salesHref({ ...state, month: today.slice(0, 7) })}
            className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-primary-ink underline-offset-4 hover:underline"
          >
            {t('month.current')}
          </Link>
        )}
      </div>

      <section aria-label={t('cards.label')} className="grid grid-cols-2 gap-2.5 desk:grid-cols-4">
        {CARDS.map((card) => (
          <Link
            key={card}
            href={salesHref({ ...state, card })}
            aria-current={state.card === card ? 'true' : undefined}
            data-testid={`sale-card-${card}`}
            className="flex min-h-11 flex-col gap-0.5 rounded-xl border bg-card px-4 py-3 transition-colors hover:bg-muted focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid aria-current:border-primary aria-current:bg-primary-soft"
          >
            <span className="text-xl leading-tight font-bold break-words text-ink">
              {content[card].value}
            </span>
            <span className="text-xs font-semibold text-muted-foreground">
              {t(`cards.${card}`)}
            </span>
            {content[card].note ? (
              <span className="text-xs break-words text-muted-foreground">
                {content[card].note}
              </span>
            ) : null}
            {!showMoney && (card === 'sold' || card === 'open') ? (
              <span className="sr-only">{t('cards.moneyHidden')}</span>
            ) : null}
          </Link>
        ))}
      </section>
    </div>
  )
}
