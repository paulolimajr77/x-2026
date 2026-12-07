'use client'
// Busca e chips da lista. A busca preserva o filtro; trocar de filtro ou de busca volta à
// primeira página. Os chips são links (funcionam sem JavaScript) com aria-current no atual.
import { Search } from 'lucide-react'
import Form from 'next/form'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { listHref, type PatientFilter } from '@/lib/patients/list'

const CHIPS = [
  { key: 'active', label: 'filters.active' },
  { key: 'inactive', label: 'filters.inactive' },
  { key: 'with_appointments', label: 'filters.withAppointments' },
  { key: 'without_appointments', label: 'filters.withoutAppointments' },
] as const satisfies readonly { key: PatientFilter; label: string }[]

// Filtros que vêm dos cartões: o chip só aparece enquanto estiverem ligados. O retorno não
// está aqui: o cartão dele abre a tela da fila.
const CARD_CHIPS = [
  { key: 'new_this_month', label: 'indicators.newThisMonth' },
] as const satisfies readonly { key: PatientFilter; label: string }[]

export function PatientFilters({ q, filter }: { q: string; filter: PatientFilter }) {
  const t = useTranslations('patients')

  return (
    <Form
      action="/pacientes"
      role="search"
      className="flex flex-wrap items-center gap-2.5 border-b px-[18px] py-4 max-tab:px-3.5"
    >
      <input type="hidden" name="filtro" value={filter} />
      <div className="relative min-w-0 flex-1 basis-56 max-tab:basis-full">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          key={q}
          type="search"
          name="q"
          defaultValue={q}
          maxLength={120}
          aria-label={t('search.label')}
          placeholder={t('search.placeholder')}
          className="pl-9"
        />
      </div>
      <Button type="submit" variant="outline">
        {t('search.submit')}
      </Button>
      {q ? (
        <Button asChild variant="link" className="max-desk:min-h-11">
          <Link href={listHref({ q: '', filter, page: 1 })}>{t('search.clear')}</Link>
        </Button>
      ) : null}
      <div className="flex w-full flex-wrap gap-2" role="group" aria-label={t('filters.label')}>
        {[...CHIPS, ...CARD_CHIPS.filter((chip) => chip.key === filter)].map((chip) => (
          <Link
            key={chip.key}
            href={listHref({ q: '', filter: chip.key, page: 1 })}
            aria-current={filter === chip.key ? 'page' : undefined}
            className={
              filter === chip.key
                ? 'inline-flex min-h-11 items-center rounded-full border border-transparent bg-primary-soft px-3 text-sm font-bold text-primary-ink'
                : 'inline-flex min-h-11 items-center rounded-full border bg-card px-3 text-sm font-semibold text-foreground hover:bg-muted'
            }
          >
            {t(chip.label)}
          </Link>
        ))}
      </div>
    </Form>
  )
}
