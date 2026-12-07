'use client'
// Os quatro cartões do topo da lista. Cada número é do filtro inteiro, por isso o link não leva
// a busca; só o cartão do filtro ligado fica marcado (aria-current). O cartão do retorno leva a
// outra tela, não é um filtro da lista: nunca fica marcado. Com zero, mostra o 0 sem link.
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
  const CARD =
    'flex min-h-11 flex-col gap-0.5 rounded-xl border bg-card px-4 py-3 transition-colors'

  return (
    <div className="mb-[18px] grid grid-cols-2 gap-2.5 desk:grid-cols-4">
      {CARDS.map((card) => {
        const count = indicators[card.key]
        const content = (
          <>
            <span className="text-2xl leading-tight font-bold text-ink">{count}</span>
            <span className="text-xs font-semibold break-words text-muted-foreground">
              {t(`indicators.${card.key}`)}
            </span>
          </>
        )
        // Nada precisa de retorno: mostra o 0 sem link (não há fila para abrir).
        if (card.key === 'needReturn' && count === 0) {
          return (
            <div key={card.key} className={CARD} data-testid={`patient-indicator-${card.key}`}>
              {content}
            </div>
          )
        }
        // O cartão do retorno leva à fila, não é um filtro da lista: sem aria-current.
        if (card.key === 'needReturn') {
          return (
            <Link
              key={card.key}
              href={RETURN_PATH}
              className={`${CARD} hover:bg-muted focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid`}
              data-testid={`patient-indicator-${card.key}`}
            >
              {content}
            </Link>
          )
        }
        return (
          <Link
            key={card.key}
            href={listHref({ q: '', filter: card.filter, page: 1 })}
            aria-current={filter === card.filter ? 'true' : undefined}
            className={`${CARD} hover:bg-muted focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid aria-current:border-primary aria-current:bg-primary-soft`}
            data-testid={`patient-indicator-${card.key}`}
          >
            {content}
          </Link>
        )
      })}
    </div>
  )
}
