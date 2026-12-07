'use client'
// Os quatro cartões do topo da lista. Cada número é do filtro inteiro, por isso o link não leva
// a busca; o cartão do filtro ligado fica marcado.
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { listHref, type PatientFilter } from '@/lib/patients/list'
import { RETURN_PATH } from '@/lib/patients/return-queue'

export type PatientIndicatorsData = {
  active: number
  needReturn: number
  withAppointments: number
  newThisMonth: number
}

// O cartão do retorno não filtra a lista: leva à tela da fila (faixas, quadro e painel).
const CARDS = [
  { key: 'active', filter: 'active' },
  { key: 'needReturn', filter: 'need_return' },
  { key: 'withAppointments', filter: 'with_appointments' },
  { key: 'newThisMonth', filter: 'new_this_month' },
] as const satisfies readonly { key: keyof PatientIndicatorsData; filter: PatientFilter }[]

export function PatientIndicators({
  indicators,
  filter,
}: {
  indicators: PatientIndicatorsData
  filter: PatientFilter
}) {
  const t = useTranslations('patients')

  return (
    <div className="mb-[18px] grid grid-cols-2 gap-2.5 desk:grid-cols-4">
      {CARDS.map((card) => (
        <Link
          key={card.key}
          href={
            card.key === 'needReturn'
              ? RETURN_PATH
              : listHref({ q: '', filter: card.filter, page: 1 })
          }
          aria-current={filter === card.filter ? 'true' : undefined}
          className="flex min-h-11 flex-col gap-0.5 rounded-xl border bg-card px-4 py-3 transition-colors hover:bg-muted focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid aria-current:border-primary aria-current:bg-primary-soft"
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
