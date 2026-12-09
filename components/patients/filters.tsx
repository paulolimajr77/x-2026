'use client'
// Busca e pílulas da lista. A busca roda no Enter e 300 ms depois de parar de digitar, preserva o
// filtro e volta à primeira página; o campo não é recriado, para não perder o foco nem o que está
// sendo digitado. As pílulas são links (funcionam sem JavaScript) com aria-current na atual.
import { Search } from 'lucide-react'
import Form from 'next/form'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { listHref, type PatientFilter } from '@/lib/patients/list'

const SEARCH_DELAY_MS = 300

const STATUS_CHIPS = [
  { key: 'active', label: 'filters.active' },
  { key: 'inactive', label: 'filters.inactive' },
] as const satisfies readonly { key: PatientFilter; label: string }[]

const APPOINTMENT_CHIPS = [
  { key: 'with_appointments', label: 'filters.withAppointments' },
  { key: 'without_appointments', label: 'filters.withoutAppointments' },
] as const satisfies readonly { key: PatientFilter; label: string }[]

// Filtros que vêm dos quadros: a pílula só aparece enquanto estiverem ligados. O retorno não
// está aqui: o quadro dele abre a tela da fila.
const CARD_CHIPS = [
  { key: 'upcoming', label: 'indicators.upcoming' },
  { key: 'new_this_month', label: 'indicators.newThisMonth' },
] as const satisfies readonly { key: PatientFilter; label: string }[]

const CHIP =
  'inline-flex min-h-[34px] items-center rounded-full border px-[13px] text-sm font-semibold max-desk:min-h-11'

export function PatientFilters({
  q,
  filter,
  canRequestData,
}: {
  q: string
  filter: PatientFilter
  /** patients.edit: só quem pode pedir dados vê o filtro dos pedidos sem resposta. */
  canRequestData: boolean
}) {
  const t = useTranslations('patients')
  const router = useRouter()
  const input = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // Buscas que este campo pediu e ainda não voltaram no endereço.
  const pending = useRef<string[]>([])
  const seen = useRef({ q, filter })

  useEffect(() => {
    if (seen.current.q === q && seen.current.filter === filter) return
    const sameFilter = seen.current.filter === filter
    seen.current = { q, filter }
    const asked = pending.current.indexOf(q)
    // É a resposta de uma busca daqui: o que a pessoa continuou a escrever fica como está.
    if (sameFilter && asked >= 0) {
      pending.current = pending.current.slice(asked + 1)
      return
    }
    // Mudou por fora (pílula, "Limpar", voltar): o campo acompanha o endereço.
    clearTimeout(timer.current)
    pending.current = []
    if (input.current) input.current.value = q
  }, [q, filter])

  // Quem clica num link antes de a busca disparar (paciente, quadro, pílula, página) já escolheu
  // para onde ir: a busca adiada não pode trazê-lo de volta.
  useEffect(() => {
    const cancel = (event: MouseEvent) => {
      if ((event.target as Element).closest('a')) clearTimeout(timer.current)
    }
    document.addEventListener('click', cancel, true)
    return () => {
      document.removeEventListener('click', cancel, true)
      clearTimeout(timer.current)
    }
  }, [])

  const search = (value: string) => {
    clearTimeout(timer.current)
    const next = value.trim()
    if (next === (pending.current.at(-1) ?? seen.current.q)) return
    pending.current.push(next)
    router.replace(listHref({ q: next, filter: seen.current.filter, page: 1 }), { scroll: false })
  }

  const chip = ({ key, label }: { key: PatientFilter; label: Parameters<typeof t>[0] }) => (
    <Link
      key={key}
      href={listHref({ q: '', filter: key, page: 1 })}
      aria-current={filter === key ? 'page' : undefined}
      className={
        filter === key
          ? `${CHIP} border-ink bg-ink text-card`
          : `${CHIP} bg-card text-foreground hover:bg-muted`
      }
    >
      {t(label)}
    </Link>
  )

  return (
    <Form
      action="/pacientes"
      role="search"
      onSubmit={(event) => {
        event.preventDefault()
        search(input.current?.value ?? '')
      }}
      // No computador são duas linhas (busca com Ativos e Inativos; o resto embaixo); no celular
      // tudo corre numa só.
      className="flex flex-col gap-2.5 px-[18px] py-4 max-tab:flex-row max-tab:flex-wrap max-tab:px-3.5"
    >
      <input type="hidden" name="filtro" value={filter} />
      <div className="flex flex-wrap items-center gap-2.5 max-tab:contents">
        <div className="relative min-w-0 flex-1 basis-56 desk:max-w-[446px] max-tab:basis-full">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={input}
            type="search"
            name="q"
            defaultValue={q}
            maxLength={120}
            aria-label={t('search.label')}
            placeholder={t('search.placeholder')}
            className="bg-background pl-9"
            onChange={(event) => {
              const { value } = event.target
              clearTimeout(timer.current)
              timer.current = setTimeout(() => search(value), SEARCH_DELAY_MS)
            }}
          />
        </div>
        {q ? (
          <Button asChild variant="link" className="max-desk:min-h-11">
            <Link href={listHref({ q: '', filter, page: 1 })}>{t('search.clear')}</Link>
          </Button>
        ) : null}
        {STATUS_CHIPS.map(chip)}
      </div>
      <div className="flex flex-wrap gap-2.5 max-tab:contents">
        {APPOINTMENT_CHIPS.map(chip)}
        {canRequestData ? chip({ key: 'intake_pending', label: 'filters.intakePending' }) : null}
        {CARD_CHIPS.filter((item) => item.key === filter).map(chip)}
      </div>
    </Form>
  )
}
