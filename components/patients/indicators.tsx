'use client'
// Os quatro cartões do topo da lista. Cada um leva à lista já filtrada, mantendo a busca.
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { listHref, type PatientFilter } from '@/lib/patients/list'

export type PatientIndicatorsData = {
  active: number
  needReturn: number
  withAppointments: number
  newThisMonth: number
}

const CARDS = [
  { key: 'active', filter: 'active' },
  { key: 'needReturn', filter: 'need_return' },
  { key: 'withAppointments', filter: 'with_appointments' },
  { key: 'newThisMonth', filter: 'new_this_month' },
] as const satisfies readonly { key: keyof PatientIndicatorsData; filter: PatientFilter }[]

export function PatientIndicators({
  indicators,
  q,
}: {
  indicators: PatientIndicatorsData
  q: string
}) {
  const t = useTranslations('patients')

  return (
    <div className="mb-[18px] grid grid-cols-2 gap-2.5 desk:grid-cols-4">
      {CARDS.map((card) => (
        <Link
          key={card.key}
          href={listHref({ q, filter: card.filter, page: 1 })}
          className="flex min-h-11 flex-col gap-0.5 rounded-xl border bg-card px-4 py-3 transition-colors hover:bg-muted focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
          data-testid={`patient-indicator-${card.key}`}
        >
          <span className="text-2xl leading-tight font-bold text-ink">{indicators[card.key]}</span>
          <span className="text-xs font-semibold break-words text-muted-foreground">
            {t(`indicators.${card.key}`)}
          </span>
        </Link>
      ))}
    </div>
  )
}
