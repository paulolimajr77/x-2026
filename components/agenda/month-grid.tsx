'use client'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { monthDayCounts, type MonthCounts } from '@/lib/agenda/badges'
import type { AgendaAppointment, AgendaDay } from '@/lib/agenda/read'
import { agendaHref, occupancy, type DateNames } from '@/lib/agenda/view'
import { cn } from '@/lib/utils'
import { useNowIso } from './use-now'
import { countActive } from './week-grid'

const PILL = 'max-w-full truncate rounded-full px-2 py-px font-bold max-tab:px-0.5'

type CountRow = {
  badge: string
  count: keyof MonthCounts | 'lateCancelled' | 'pendingPayment'
  icon: string
  tone: string
  label:
    | 'countDone'
    | 'countNoShow'
    | 'countCancelled'
    | 'countLateCancelled'
    | 'countPendingPayment'
    | 'countUnrecorded'
}

/** A ordem e a cor dos contadores do dia, como na legenda. */
const COUNT_ROWS: readonly CountRow[] = [
  { badge: 'done', count: 'done', icon: '✓', tone: 'text-(--status-ok)', label: 'countDone' },
  {
    badge: 'no_show',
    count: 'noShow',
    icon: '✕',
    tone: 'text-(--status-danger)',
    label: 'countNoShow',
  },
  {
    badge: 'cancelled',
    count: 'cancelled',
    icon: '⊘',
    tone: 'text-(--status-danger)',
    label: 'countCancelled',
  },
  {
    badge: 'late_cancelled',
    count: 'lateCancelled',
    icon: '⊗',
    tone: 'text-(--status-danger)',
    label: 'countLateCancelled',
  },
  {
    badge: 'pending_payment',
    count: 'pendingPayment',
    icon: '⏳',
    tone: 'text-(--status-warn)',
    label: 'countPendingPayment',
  },
  {
    badge: 'unrecorded',
    count: 'unrecorded',
    icon: '!',
    tone: 'text-(--status-warn)',
    label: 'countUnrecorded',
  },
]

/** Mês: 6 semanas começando na segunda. Cada dia abre a visão Dia. */
export function MonthGrid({
  days,
  appointments,
  anchor,
  today,
  professionals,
  names,
}: {
  days: AgendaDay[]
  /** Já filtrados. */
  appointments: AgendaAppointment[]
  anchor: string
  today: string
  /** Quantos profissionais estão à mostra (para a ocupação). */
  professionals: number
  names: DateNames
}) {
  const t = useTranslations('agenda')
  const nowIso = useNowIso()
  const month = anchor.slice(0, 7)

  return (
    <div className="grid grid-cols-7 border-t" data-testid="agenda-month">
      {names.weekdays.map((w) => (
        <div
          key={w}
          aria-hidden="true"
          className="min-w-0 truncate border-r border-b bg-muted px-2 py-1.5 text-[0.86em] font-bold text-muted-foreground nth-[7n]:border-r-0 max-tab:px-1 max-tab:text-[0.72em]"
        >
          {w}
        </div>
      ))}
      {days.map((d) => {
        const inMonth = d.date.startsWith(month)
        const items = appointments.filter((a) => a.day === d.date)
        const count = countActive(items)
        const booked = items
          .filter((a) => a.status !== 'cancelled')
          .reduce((sum, a) => sum + a.durationMin, 0)
        const percent = occupancy(booked, d.openMin, professionals)
        const number = Number(d.date.slice(8, 10))
        const dated = `${number} ${names.monthsShort[Number(d.date.slice(5, 7)) - 1]}`
        const counts = nowIso ? monthDayCounts(items, nowIso) : null
        const rows = counts ? COUNT_ROWS.filter((r) => (counts[r.count] ?? 0) > 0) : []
        const countsText = counts
          ? rows.map((r) => t(`badges.${r.label}`, { count: counts[r.count] ?? 0 })).join(', ')
          : ''
        const summary = [
          d.holiday ? t('holidayNamed', { name: d.holiday }) : null,
          count > 0 ? t('count', { count }) : d.holiday ? null : d.closed ? t('closed') : t('free'),
          countsText || null,
        ]
          .filter(Boolean)
          .join(', ')
        const marks =
          counts && rows.length > 0 ? (
            <>
              <span
                aria-hidden="true"
                data-testid="month-counts"
                className="flex max-w-full flex-wrap items-center gap-x-0.5 leading-tight font-bold max-tab:hidden"
              >
                {rows.map((r, i) => (
                  <span key={r.badge} className={cn('whitespace-nowrap', r.tone)}>
                    {i > 0 ? <span className="text-muted-foreground"> · </span> : null}
                    {r.icon} {counts[r.count]}
                  </span>
                ))}
              </span>
              <span
                aria-hidden="true"
                data-testid="month-dots"
                className="hidden flex-wrap items-center gap-1 max-tab:flex"
              >
                {rows.map((r) => (
                  <span key={r.badge} className={cn('size-1.5 rounded-full bg-current', r.tone)} />
                ))}
              </span>
            </>
          ) : null
        return (
          <Link
            key={d.date}
            href={agendaHref('day', d.date)}
            data-testid="month-day"
            data-date={d.date}
            aria-current={d.date === today ? 'date' : undefined}
            aria-label={`${t('openDay', { date: dated })}: ${summary}`}
            title={summary}
            className={cn(
              'flex min-h-[92px] min-w-0 flex-col items-start gap-1 overflow-hidden border-r border-b px-2 py-1.5 text-[0.86em] nth-[7n]:border-r-0 hover:bg-muted max-tab:min-h-[58px] max-tab:px-0.5 max-tab:py-1 max-tab:text-[0.72em]',
              !inMonth && 'text-muted-foreground opacity-60',
              d.date === today && 'shadow-[inset_0_0_0_2px_var(--p)]',
            )}
          >
            <strong>{number}</strong>
            {inMonth ? (
              <>
                {d.holiday ? (
                  <span className={cn(PILL, 'bg-danger-soft text-danger')} title={d.holiday}>
                    {t('holiday')}
                  </span>
                ) : null}
                {count > 0 ? (
                  <>
                    <span className={cn(PILL, 'bg-primary-soft text-primary-ink')}>
                      {t('countShort', { count })}
                    </span>
                    {marks}
                    <span
                      aria-hidden="true"
                      title={t('occupancy', { percent })}
                      className="mt-auto block h-1.5 w-full overflow-hidden rounded-full bg-muted"
                    >
                      <span
                        className="block h-full rounded-full bg-brand"
                        style={{ width: `${percent}%` }}
                      />
                    </span>
                  </>
                ) : (
                  <>
                    {d.holiday ? null : (
                      <span className="max-w-full truncate text-muted-foreground">
                        {d.closed ? t('closed') : t('free')}
                      </span>
                    )}
                    {/* Dia só com desmarcados: não conta como ocupado, mas o contador aparece. */}
                    {marks}
                  </>
                )}
              </>
            ) : null}
          </Link>
        )
      })}
    </div>
  )
}
