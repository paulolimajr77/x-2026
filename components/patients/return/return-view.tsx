'use client'
// Fila de retorno (tarefa 1.13): chips com contagem, busca por nome, filtro por profissional,
// alternância Fila | Quadro e o painel lateral. Os chips, as abas e a busca são links ou
// formulário GET: funcionam sem JavaScript. A busca acontece aqui, sobre as linhas recebidas.
import { ChevronRight, Search } from 'lucide-react'
import Form from 'next/form'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { SchedulePanel } from '@/components/agenda/schedule-panel'
import { EmptyState } from '@/components/layout/EmptyState'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'
import type { ReturnCounts } from '@/lib/patients/return'
import {
  filterReturnRows,
  groupReturnRows,
  RETURN_CHIPS,
  type ReturnParams,
} from '@/lib/patients/return-queue'
import type { SchedulePrefill } from '@/components/agenda/schedule-panel'
import { ReturnPanel, type ReturnRow } from './return-panel'

/** Colunas do quadro, na ordem da tela. */
const BOARD_BUCKETS = ['90_plus', '60_90', '30_60', '0_30', 'inactive'] as const

const VIEWS = [
  { key: 'queue', label: 'views.queue' },
  { key: 'board', label: 'views.board' },
] as const

/** Busca sem acento e sem diferença de maiúsculas. */
const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

function returnHref(params: ReturnParams, patch: Partial<ReturnParams>): string {
  const next = { ...params, ...patch }
  const search = new URLSearchParams()
  if (next.view !== 'queue') search.set('view', next.view)
  if (next.chip !== 'queue') search.set('chip', next.chip)
  if (next.q !== '') search.set('q', next.q)
  if (next.professional !== null) search.set('professional', next.professional)
  const query = search.toString()
  return query === '' ? '/pacientes/retorno' : `/pacientes/retorno?${query}`
}

export function ReturnView({
  rows,
  params,
  counts,
  professionals,
  canWrite,
  scheduleOptions,
  today,
}: {
  rows: ReturnRow[]
  params: ReturnParams
  counts: ReturnCounts
  professionals: { id: string; name: string }[]
  canWrite: boolean
  /** Nulo = quem vê a fila não agenda. */
  scheduleOptions: ScheduleOptions | null
  /** Hoje no fuso da clínica. */
  today: string
}) {
  const t = useTranslations('patients.return')
  const ta = useTranslations('agenda.schedule')
  const locale = useLocale()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [scheduling, setScheduling] = useState<ReturnRow | null>(null)
  const [scheduled, setScheduled] = useState(false)

  const shortDate = (day: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeZone: 'UTC' }).format(
      new Date(`${day}T00:00:00Z`),
    )
  const daysText = (row: ReturnRow) =>
    row.days === 0 ? t('visitedToday') : t('daysAgo', { days: row.days })
  const contactText = (row: ReturnRow) =>
    row.contact.kind === 'none'
      ? t('contact.none')
      : row.contact.kind === 'today'
        ? t('contact.today')
        : t('contact.days', { days: row.contact.days })

  // O painel olha sempre a linha atual: se o paciente saiu da fila depois de gravar, fecha.
  const selected = rows.find((row) => row.id === selectedId) ?? null
  const bySearch =
    params.q === '' ? rows : rows.filter((row) => fold(row.name).includes(fold(params.q)))
  const visible = filterReturnRows(bySearch, params.chip)
  const groups = groupReturnRows(visible)

  const label = (row: ReturnRow): SchedulePrefill['patient'] => ({
    id: row.id,
    full_name: row.name,
    preferred_name: null,
    phone_last4: null,
  })

  const chipLink = (chip: ReturnParams['chip'], count: number, current: boolean) => (
    <Link
      key={chip}
      href={returnHref(params, { chip })}
      aria-current={current ? 'page' : undefined}
      className={
        current
          ? 'inline-flex min-h-11 items-center gap-1.5 rounded-full border border-transparent bg-primary-soft px-3 text-sm font-bold text-primary-ink'
          : 'inline-flex min-h-11 items-center gap-1.5 rounded-full border bg-card px-3 text-sm font-semibold text-foreground hover:bg-muted'
      }
    >
      <span>{t(`chips.${chip}` as never)}</span>
      <span aria-hidden="true" className="text-xs font-normal text-muted-foreground">
        {count}
      </span>
      <span className="sr-only">{t('chips.countLabel', { count })}</span>
    </Link>
  )

  const rowItem = (row: ReturnRow) => (
    <li key={row.id} className="border-b last:border-b-0" data-testid="return-row">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 pt-3">
        <Link
          href={`/pacientes/${row.id}`}
          className="inline-flex min-h-11 items-center font-bold break-words text-ink hover:underline"
        >
          {row.name}
        </Link>
        <span className="inline-flex min-h-6 items-center rounded-full border px-2 text-xs font-semibold text-muted-foreground">
          {t(`bucket.${row.bucket}` as never)}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="ml-auto shrink-0"
          aria-label={t('openDetails', { name: row.name })}
          onClick={() => setSelectedId(row.id)}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
      <button
        type="button"
        onClick={() => setSelectedId(row.id)}
        className="flex w-full flex-col gap-0.5 px-3.5 pb-3 text-left text-xs text-muted-foreground hover:bg-muted"
      >
        <span>{daysText(row)}</span>
        <span>{contactText(row)}</span>
        {row.nextContactOn ? (
          <span>{t('nextContact', { date: shortDate(row.nextContactOn) })}</span>
        ) : null}
      </button>
    </li>
  )

  return (
    <>
      <PageHeader
        breadcrumb={t('breadcrumb')}
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <div className="flex gap-1" role="group" aria-label={t('views.label')}>
            {VIEWS.map((view) => (
              <Button
                key={view.key}
                asChild
                variant={params.view === view.key ? 'default' : 'outline'}
              >
                <Link
                  href={returnHref(params, { view: view.key })}
                  aria-current={params.view === view.key ? 'page' : undefined}
                >
                  {t(view.label)}
                </Link>
              </Button>
            ))}
          </div>
        }
      />

      {scheduled ? (
        <Alert variant="ok" role="status" className="mb-4" data-testid="appointment-created">
          {ta('created')}
        </Alert>
      ) : null}

      <div className="flex flex-col gap-4">
        <Form
          action="/pacientes/retorno"
          role="search"
          className="flex flex-wrap items-end gap-2.5"
        >
          <input type="hidden" name="view" value={params.view} />
          <input type="hidden" name="chip" value={params.chip} />
          {professionals.length === 0 && params.professional !== null ? (
            <input type="hidden" name="professional" value={params.professional} />
          ) : null}
          <div className="relative min-w-0 flex-1 basis-56">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              key={params.q}
              type="search"
              name="q"
              defaultValue={params.q}
              maxLength={80}
              aria-label={t('search.label')}
              placeholder={t('search.placeholder')}
              className="pl-9"
            />
          </div>
          <Button type="submit" variant="outline">
            {t('search.submit')}
          </Button>
          {params.q !== '' ? (
            <Button asChild variant="link" className="max-desk:min-h-11">
              <Link href={returnHref(params, { q: '' })}>{t('search.clear')}</Link>
            </Button>
          ) : null}
          {professionals.length > 0 ? (
            <div className="flex min-w-0 flex-col gap-1 basis-52">
              <label htmlFor="return-professional" className="text-xs font-semibold">
                {t('professional.label')}
              </label>
              <NativeSelect
                id="return-professional"
                name="professional"
                defaultValue={params.professional ?? ''}
              >
                <NativeSelectOption value="">{t('professional.all')}</NativeSelectOption>
                {professionals.map((professional) => (
                  <NativeSelectOption key={professional.id} value={professional.id}>
                    {professional.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          ) : null}
        </Form>

        <div className="flex flex-wrap gap-2" role="group" aria-label={t('chips.label')}>
          {RETURN_CHIPS.map((chip) => chipLink(chip, counts[chip], chip === params.chip))}
        </div>

        {rows.length === 0 ? (
          <EmptyState title={t('empty.title')} description={t('empty.description')} />
        ) : visible.length === 0 ? (
          <EmptyState
            title={params.q === '' ? t('empty.chip') : t('empty.search')}
            icon={<Search />}
          />
        ) : params.view === 'board' ? (
          <div className="grid gap-3 tab:grid-cols-2 desk:grid-cols-5">
            {BOARD_BUCKETS.map((bucket) => {
              const cards = visible.filter((row) => row.bucket === bucket)
              return (
                <section
                  key={bucket}
                  aria-label={t(`bucket.${bucket}` as never)}
                  className="flex flex-col gap-2 rounded-xl border bg-card p-3"
                  data-testid={`return-board-${bucket}`}
                >
                  <h2 className="font-heading text-sm font-semibold text-foreground">
                    {t(`bucket.${bucket}` as never)}
                  </h2>
                  <ul className="flex flex-col gap-2">
                    {cards.map((row) => (
                      <li key={row.id} className="rounded-lg border p-2">
                        <Link
                          href={`/pacientes/${row.id}`}
                          className="inline-flex min-h-11 items-center font-semibold break-words text-ink hover:underline"
                        >
                          {row.name}
                        </Link>
                        <p className="text-xs text-muted-foreground">{daysText(row)}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              )
            })}
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {groups.scheduled.length > 0 ? (
              <section aria-label={t('groups.scheduled')} className="rounded-xl border bg-card">
                <h2 className="border-b px-3.5 py-3 font-heading text-sm font-semibold text-foreground">
                  {t('groups.scheduled')}
                </h2>
                <ul className="flex flex-col">{groups.scheduled.map(rowItem)}</ul>
              </section>
            ) : null}
            {groups.needContact.length > 0 ? (
              <section
                aria-label={t('groups.needContact')}
                className="rounded-xl border bg-card"
                data-testid="return-need-contact"
              >
                <h2 className="border-b px-3.5 py-3 font-heading text-sm font-semibold text-foreground">
                  {t('groups.needContact')}
                </h2>
                <ul className="flex flex-col">{groups.needContact.map(rowItem)}</ul>
              </section>
            ) : null}
          </div>
        )}
      </div>

      {selected ? (
        <ReturnPanel
          row={selected}
          today={today}
          canWrite={canWrite}
          canSchedule={scheduleOptions !== null}
          onSchedule={() => {
            setScheduling(selected)
            setSelectedId(null)
          }}
          onClose={() => setSelectedId(null)}
        />
      ) : null}

      {scheduling && scheduleOptions ? (
        <SchedulePanel
          options={scheduleOptions}
          prefill={{ patient: label(scheduling) }}
          onClose={() => setScheduling(null)}
          onCreated={() => setScheduled(true)}
        />
      ) : null}
    </>
  )
}
