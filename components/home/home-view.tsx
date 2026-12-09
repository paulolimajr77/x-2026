'use client'
// Início (1.22): cabeçalho, guia de configuração, os quatro indicadores e o painel do dia.
// A tela só junta o que public.home_overview já calculou com a permissão de quem está logado.
import { BellIcon, CalendarDaysIcon, TriangleAlertIcon, WalletIcon } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { Orbit } from '@/components/layout/Orbit'
import { Card } from '@/components/ui/card'
import { formatCivilDate, formatInstant } from '@/lib/dates'
import { formatMoney } from '@/lib/money'
import { greetingKey } from '@/lib/home/greeting'
import {
  minutesUntil,
  pendingOverdue,
  pendingTotal,
  type HomeOverview,
  type HomeScope,
} from '@/lib/home/overview'
import type { SetupStep } from '@/lib/home/setup'
import { BirthdaysCard } from './birthdays-card'
import { FinanceCard } from './finance-card'
import { MyDay } from './my-day'
import { PendingCard } from './pending-card'
import { SetupGuide } from './setup-guide'

export type HomeBrand = {
  id: string
  currency: 'BRL' | 'EUR'
  locale: 'pt-BR' | 'pt-PT'
  timezone: string
}

export function HomeView({
  org,
  name,
  today,
  nowIso,
  hour,
  scope,
  teamScope,
  overview,
  setup,
}: {
  org: HomeBrand
  /** Primeiro nome de quem está logado, para a saudação. */
  name: string
  today: string
  nowIso: string
  hour: number
  scope: HomeScope
  teamScope: boolean
  overview: HomeOverview
  setup: { steps: SetupStep[]; done: number } | null
}) {
  const t = useTranslations('home')
  const locale = useLocale()
  const counts = overview.today?.counts
  const totalToday = counts ? counts.done + counts.scheduled : 0
  const next = overview.next
  const money = { currency: org.currency, locale: org.locale }
  // "em 25 min" ou "em 6h17": o texto vem do i18n; só a conta é feita aqui.
  const until = (at: string) => {
    const minutes = minutesUntil(at, nowIso)
    return minutes < 60
      ? t('time.inMinutes', { minutes })
      : t('time.inHours', {
          hours: Math.floor(minutes / 60),
          minutes: String(minutes % 60).padStart(2, '0'),
        })
  }

  return (
    <div className="flex flex-col gap-3.5">
      <header className="pb-1">
        <p className="text-xs text-muted-foreground">{formatCivilDate(today, locale, 'full')}</p>
        <h1 className="text-[1.75em] leading-tight font-bold break-words text-ink">
          {t(`greeting.${greetingKey(hour)}`, { name })}
        </h1>
        <Orbit />
        {overview.today ? (
          <p className="mt-1 text-muted-foreground">
            {scope === 'team'
              ? t('header.teamCount', { count: totalToday })
              : t('header.myCount', { count: totalToday })}
          </p>
        ) : null}
      </header>

      {setup && overview.setup && !overview.setup.hidden ? (
        <SetupGuide orgId={org.id} steps={setup.steps} done={setup.done} />
      ) : null}

      {overview.today || overview.finance ? (
        <div className="grid grid-cols-2 gap-3.5 desk:grid-cols-4">
          {overview.today && counts ? (
            <>
              <Indicator
                icon={<CalendarDaysIcon />}
                label={t('indicators.today')}
                value={String(counts.done + counts.scheduled)}
                hint={t('indicators.todayHint', {
                  done: counts.done,
                  scheduled: counts.scheduled,
                })}
              />
              <Indicator
                icon={<BellIcon />}
                label={t('indicators.next')}
                value={next ? formatInstant(next.starts_at, locale, org.timezone, 'time') : '—'}
                hint={
                  next
                    ? `${next.patient_short || next.patient || t('unknownPatient')} · ${until(next.starts_at)}`
                    : t('indicators.noNext')
                }
              />
            </>
          ) : null}
          {overview.pending ? (
            <Indicator
              icon={<TriangleAlertIcon />}
              label={t('indicators.pending')}
              value={String(pendingTotal(overview.pending))}
              hint={
                pendingOverdue(overview.pending) > 0
                  ? t('indicators.pendingHint', { count: pendingOverdue(overview.pending) })
                  : t('indicators.upToDate')
              }
            />
          ) : null}
          {overview.finance ? (
            <Indicator
              icon={<WalletIcon />}
              label={t('indicators.result')}
              value={formatMoney(overview.finance.month.result_cents, money.currency, money.locale)}
              hint={t('indicators.resultHint', {
                value: formatMoney(overview.finance.month.in_cents, money.currency, money.locale),
              })}
            />
          ) : null}
        </div>
      ) : null}

      {overview.today || overview.pending || overview.birthdays || overview.finance ? (
        <div
          className={
            overview.today
              ? 'grid min-w-0 gap-3.5 desk:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]'
              : 'grid min-w-0 gap-3.5 desk:grid-cols-2'
          }
        >
          {overview.today ? (
            <MyDay
              items={overview.today.items}
              counts={overview.today.counts}
              scope={scope}
              teamScope={teamScope}
              nowIso={nowIso}
              timezone={org.timezone}
            />
          ) : null}
          <div className="flex min-w-0 flex-col gap-3.5">
            {overview.pending ? <PendingCard pending={overview.pending} money={money} /> : null}
            {overview.birthdays ? (
              <BirthdaysCard birthdays={overview.birthdays} todayDay={Number(today.slice(8, 10))} />
            ) : null}
            {overview.finance ? <FinanceCard finance={overview.finance} money={money} /> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function Indicator({
  icon,
  label,
  value,
  hint,
}: {
  icon: React.ReactNode
  label: string
  value: string
  hint: string
}) {
  return (
    <Card className="min-w-0 gap-2 px-5 py-[18px] max-tab:p-3.5">
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0 break-words text-muted-foreground">{label}</span>
        <span
          aria-hidden="true"
          className="flex size-9 flex-none items-center justify-center rounded-lg bg-primary-soft text-primary-ink [&>svg]:size-[18px]"
        >
          {icon}
        </span>
      </span>
      <span className="font-heading text-[2em] leading-none font-bold break-words text-ink">
        {value}
      </span>
      <span className="text-xs break-words text-muted-foreground">{hint}</span>
    </Card>
  )
}
