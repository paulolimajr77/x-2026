'use client'
// Financeiro do Início (1.22): resultado do dia ou do mês, entradas, saídas, a receber e a pagar.
import Link from 'next/link'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Card, CardContent } from '@/components/ui/card'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatMoney } from '@/lib/money'
import type { HomeFinance, HomeFinancePeriod } from '@/lib/home/overview'

type Period = 'today' | 'month'

export function FinanceCard({
  finance,
  money,
}: {
  finance: HomeFinance
  money: { currency: 'BRL' | 'EUR'; locale: 'pt-BR' | 'pt-PT' }
}) {
  const t = useTranslations('home.finance')
  const [period, setPeriod] = useState<Period>('month')
  const data: HomeFinancePeriod = finance[period]
  const amount = (cents: number) => formatMoney(cents, money.currency, money.locale)

  return (
    <Card className="min-w-0 gap-0 py-0 max-tab:py-0" data-testid="finance-card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-[18px] max-tab:px-3.5">
        <h2 className="text-[1.1em] font-semibold text-ink">{t('title')}</h2>
        <ToggleGroup
          type="single"
          spacing={0.5}
          value={period}
          onValueChange={(next) => {
            if (next === 'today' || next === 'month') setPeriod(next)
          }}
          aria-label={t('title')}
          className="bg-muted p-[3px]"
        >
          <ToggleGroupItem value="today" variant="segment" className="h-10 max-desk:h-11">
            {t('today')}
          </ToggleGroupItem>
          <ToggleGroupItem value="month" variant="segment" className="h-10 max-desk:h-11">
            {t('month')}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      <CardContent className="pt-2 pb-[18px] max-tab:px-3.5">
        <p className="font-heading text-[2em] leading-none font-bold break-words text-ink">
          {amount(data.result_cents)}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{t('result')}</p>

        <dl className="mt-2 flex flex-col">
          <Row label={t('in')} value={amount(data.in_cents)} />
          <Row label={t('out')} value={amount(data.out_cents)} />
          <Row label={t('toReceive')} value={amount(data.to_receive_cents)} />
          <Row label={t('toPay')} value={amount(data.to_pay_cents)} />
        </dl>

        <Link
          href="/financeiro/lancamentos"
          className="mt-2 inline-flex text-sm font-bold text-primary-ink underline"
        >
          {t('entries')}
        </Link>
      </CardContent>
    </Card>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-t py-1.5 first:border-t-0">
      <dt className="min-w-0 truncate text-sm text-muted-foreground">{label}</dt>
      <dd className="flex-none text-sm font-semibold whitespace-nowrap text-ink">{value}</dd>
    </div>
  )
}
