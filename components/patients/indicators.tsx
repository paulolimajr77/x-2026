'use client'
// Os quatro quadros do topo da lista. Cada número é do filtro inteiro, por isso o link não leva
// a busca; fica marcado (aria-current) o quadro do filtro ligado, menos o de "Ativos", que é o
// estado inicial. O quadro do retorno leva a
// outra tela, não é um filtro da lista: nunca fica marcado. Com zero, mostra o 0 sem link.
import { CalendarIcon, PlusIcon, RouteIcon, UsersIcon } from 'lucide-react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { listHref, type PatientFilter } from '@/lib/patients/list'
import { RETURN_PATH } from '@/lib/patients/return-queue'

export type PatientIndicatorsData = {
  active: number
  registered: number
  needReturn: number
  upcoming: number
  newThisMonth: number
}

const CARDS = [
  { key: 'active', filter: 'active', Icon: UsersIcon },
  { key: 'needReturn', filter: 'need_return', Icon: RouteIcon },
  { key: 'upcoming', filter: 'upcoming', Icon: CalendarIcon },
  { key: 'newThisMonth', filter: 'new_this_month', Icon: PlusIcon },
] as const

const CARD =
  'flex min-h-11 min-w-0 flex-col gap-2 rounded-xl border bg-card px-5 py-[18px] transition-colors max-tab:p-3.5'
const LINK = `${CARD} hover:bg-muted focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid`

export function PatientIndicators({
  indicators,
  filter,
  today,
}: {
  indicators: PatientIndicatorsData
  filter: PatientFilter
  /** Dia de hoje no fuso da clínica (AAAA-MM-DD): dá o mês de "desde 1 de …". */
  today: string
}) {
  const t = useTranslations('patients')
  const locale = useLocale()
  const month = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(
    new Date(`${today}T00:00:00Z`),
  )
  const hints = {
    active: t('indicators.activeHint', { total: indicators.registered }),
    needReturn: t('indicators.needReturnHint'),
    upcoming: t('indicators.upcomingHint'),
    newThisMonth: t('indicators.newThisMonthHint', { month }),
  }

  return (
    <div className="mb-[18px] grid grid-cols-2 gap-3.5 desk:grid-cols-4">
      {CARDS.map(({ key, filter: cardFilter, Icon }) => {
        const count = indicators[key]
        const content = (
          <>
            <span className="flex items-start justify-between gap-2">
              <span className="min-w-0 break-words text-muted-foreground">
                {t(`indicators.${key}`)}
              </span>
              <span
                aria-hidden="true"
                className="flex size-9 flex-none items-center justify-center rounded-lg bg-primary-soft text-primary-ink"
              >
                <Icon className="size-[18px]" />
              </span>
            </span>
            <span className="font-heading text-[2em] leading-none font-bold text-ink">{count}</span>
            <span className="text-xs break-words text-muted-foreground">{hints[key]}</span>
          </>
        )
        const testId = `patient-indicator-${key}`
        if (key === 'needReturn') {
          // Nada precisa de retorno: mostra o 0 sem link (não há fila para abrir).
          return count === 0 ? (
            <div key={key} className={CARD} data-testid={testId}>
              {content}
            </div>
          ) : (
            <Link key={key} href={RETURN_PATH} className={LINK} data-testid={testId}>
              {content}
            </Link>
          )
        }
        return (
          <Link
            key={key}
            href={listHref({ q: '', filter: cardFilter, page: 1 })}
            // Ao entrar na tela ("Ativos") os quatro ficam iguais, como no desenho.
            aria-current={filter === cardFilter && cardFilter !== 'active' ? 'true' : undefined}
            className={`${LINK} aria-current:border-primary aria-current:bg-primary-soft`}
            data-testid={testId}
          >
            {content}
          </Link>
        )
      })}
    </div>
  )
}
