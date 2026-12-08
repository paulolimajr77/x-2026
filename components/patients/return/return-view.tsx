'use client'
// Fila de retorno (tarefa 1.13): trilha e voltar, busca por nome ou telefone, profissional da
// última visita, Fila | Quadro, faixas com contagem, grupos por situação e o painel do paciente
// (ao lado no computador, por cima no celular e no quadro). Os chips, as abas e a busca são
// links ou formulário GET: funcionam sem JavaScript. A busca acontece aqui, sobre as linhas
// recebidas.
import { ArrowLeft, ChevronLeft, ChevronRight, Inbox, Package, Pause, Search } from 'lucide-react'
import Form from 'next/form'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { SchedulePanel, type SchedulePrefill } from '@/components/agenda/schedule-panel'
import { EmptyState } from '@/components/layout/EmptyState'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useViewport } from '@/hooks/use-viewport'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'
import type { ReturnCounts } from '@/lib/patients/return'
import type { SaleOptions } from '@/lib/sales/read'
import { NewSalePanel } from '@/components/sales/new-sale-panel'
import {
  clearReturnFiltersHref,
  filterReturnRows,
  groupReturnRows,
  hasReturnFilters,
  matchesReturnQuery,
  RETURN_CHIPS,
  RETURN_PAGE_SIZE,
  returnHref,
  type ReturnChip,
  type ReturnParams,
} from '@/lib/patients/return-queue'
import { cn } from '@/lib/utils'
import { Dot, ReturnBoard } from './return-board'
import { ReturnPanel, ReturnPanelBody, type PanelFocus, type ReturnRow } from './return-panel'
import { ReturnQueueList } from './return-queue-list'
import type { Actions } from './return-row-menu'

const VIEWS = [
  { key: 'queue', label: 'views.queue' },
  { key: 'board', label: 'views.board' },
] as const

export function ReturnView({
  rows,
  params,
  counts,
  total,
  professionals,
  canWrite,
  scheduleOptions,
  saleOptions,
  today,
}: {
  rows: ReturnRow[]
  params: ReturnParams
  counts: ReturnCounts
  /** Linhas do recorte inteiro (chip e busca), não só da página. */
  total: number
  professionals: { id: string; name: string }[]
  canWrite: boolean
  /** Nulo = quem vê a fila não agenda. */
  scheduleOptions: ScheduleOptions | null
  /** Nulo = quem vê a fila não registra vendas. */
  saleOptions: SaleOptions | null
  /** Hoje no fuso da clínica. */
  today: string
}) {
  const t = useTranslations('patients.return')
  const ta = useTranslations('agenda.schedule')
  const ts = useTranslations('sales')
  const router = useRouter()
  const viewport = useViewport()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focus, setFocus] = useState<PanelFocus | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const [scheduling, setScheduling] = useState<ReturnRow | null>(null)
  const [scheduled, setScheduled] = useState(false)
  const [selling, setSelling] = useState<ReturnRow | null>(null)
  const [sellDone, setSellDone] = useState(false)
  const [inactiveOpen, setInactiveOpen] = useState(false)

  const bySearch = rows.filter((row) =>
    matchesReturnQuery({ name: row.name, phoneDigits: row.phoneDigits }, params.q),
  )
  const isQueue = params.view === 'queue'
  const visible = isQueue ? filterReturnRows(bySearch, params.chip) : bySearch
  const groups = groupReturnRows(visible)

  // Ao lado só no computador e na fila; no celular e no quadro, por cima. No computador a
  // primeira linha já vem escolhida. O painel olha sempre a linha atual: se o paciente saiu da
  // fila depois de gravar, fecha.
  const inline = viewport === 'desktop' && isQueue
  const chosen = visible.find((row) => row.id === selectedId) ?? null
  // A "primeira" é a que aparece primeiro na tela, na ordem dos grupos.
  const firstShown = groups.scheduled[0] ?? groups.withNext[0] ?? groups.noNext[0] ?? null
  const selected = chosen ?? (inline ? firstShown : null)

  const label = (row: ReturnRow): SchedulePrefill['patient'] => ({
    id: row.id,
    full_name: row.name,
    preferred_name: null,
    phone_last4: null,
  })

  const actions: Actions = {
    canSchedule: scheduleOptions !== null,
    canWrite,
    onSelect: (row) => {
      setFocus(null)
      setSelectedId(row.id)
    },
    // Só depois de o menu fechar, senão ele puxa o foco de volta para o botão "…".
    onFocus: (section) => setFocus((previous) => ({ section, nonce: (previous?.nonce ?? 0) + 1 })),
    onSchedule: (row) => {
      setScheduled(false)
      setScheduling(row)
      if (!inline) setSelectedId(null)
    },
  }

  const chipText = (chip: ReturnChip) => t(`chips.${chip}` as never)

  const chipCard = (chip: ReturnChip) => {
    const current = chip === params.chip
    const count = counts[chip]
    return (
      <Link
        key={chip}
        href={returnHref(params, { chip })}
        aria-current={current ? 'page' : undefined}
        className={cn(
          'flex min-h-11 items-center gap-2.5 rounded-xl border px-3.5 py-2.5 transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid',
          current ? 'border-primary bg-primary-soft' : 'bg-card hover:bg-muted',
        )}
      >
        {chip === 'queue' ? (
          <Inbox aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        ) : chip === 'ended_package' ? (
          <Package aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        ) : chip === 'inactive' ? (
          <Pause aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <Dot bucket={chip} />
        )}
        <span className="flex min-w-0 flex-col">
          <span aria-hidden="true" className="text-2xl leading-tight font-bold text-ink">
            {count}
          </span>
          <span className="text-xs font-semibold break-words text-muted-foreground">
            {chipText(chip)}
          </span>
          <span className="sr-only">{t('chips.countLabel', { count })}</span>
        </span>
      </Link>
    )
  }

  // Ninguém na fila inteira (todas as faixas), e não só no chip escolhido.
  const nobodyAtAll =
    counts['0_30'] + counts['30_60'] + counts['60_90'] + counts['90_plus'] + counts.inactive === 0

  const emptyState =
    nobodyAtAll && params.q === '' && params.professional === null ? (
      <EmptyState title={t('empty.title')} description={t('empty.description')} />
    ) : visible.length === 0 ? (
      params.q !== '' ? (
        <EmptyState title={t('empty.search')} icon={<Search />} />
      ) : isQueue &&
        params.chip === 'queue' &&
        params.professional === null &&
        params.page === 1 ? (
        <EmptyState
          title={t('empty.queueTitle')}
          description={t('empty.queueDescription')}
          icon={<Search />}
          action={
            <Button asChild variant="outline">
              <Link href={returnHref(params, { chip: '30_60' })}>{t('empty.queueAction')}</Link>
            </Button>
          }
        />
      ) : (
        <EmptyState title={t('empty.chip')} icon={<Search />} />
      )
    ) : null

  const list = (
    <ReturnQueueList
      groups={groups}
      selectedId={selected?.id ?? null}
      menu={menu}
      onMenuChange={setMenu}
      actions={actions}
    />
  )

  const pages = Math.max(1, Math.ceil(total / RETURN_PAGE_SIZE))
  const pagination =
    pages > 1 ? (
      <nav
        aria-label={t('pagination.label')}
        className="flex flex-wrap items-center justify-center gap-2"
        data-testid="return-pagination"
      >
        {params.page > 1 ? (
          <Button asChild variant="outline">
            <Link href={returnHref(params, { page: params.page - 1 })} rel="prev">
              <ChevronLeft aria-hidden="true" />
              {t('pagination.previous')}
            </Link>
          </Button>
        ) : null}
        <span className="text-sm font-semibold text-muted-foreground">
          {t('pagination.page', { page: Math.min(params.page, pages), pages })}
        </span>
        {params.page < pages ? (
          <Button asChild variant="outline">
            <Link href={returnHref(params, { page: params.page + 1 })} rel="next">
              {t('pagination.next')}
              <ChevronRight aria-hidden="true" />
            </Link>
          </Button>
        ) : null}
      </nav>
    ) : null

  return (
    <>
      <Link
        href="/pacientes"
        data-testid="return-back"
        className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary-ink hover:underline"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        {t('back')}
      </Link>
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
      {sellDone ? (
        <Alert variant="ok" role="status" className="mb-4" data-testid="sale-registered">
          {ts('registered')}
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
            <div className="flex min-w-0 basis-52 flex-col gap-1">
              <label htmlFor="return-professional" className="text-xs font-semibold">
                {t('professional.label')}
              </label>
              <NativeSelect
                id="return-professional"
                key={params.professional ?? ''}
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

        {isQueue ? (
          <div
            className="grid grid-cols-2 gap-2.5 tab:grid-cols-3 desk:grid-cols-7"
            role="group"
            aria-label={t('chips.label')}
          >
            {RETURN_CHIPS.map(chipCard)}
          </div>
        ) : null}

        {isQueue ? (
          <div className="flex flex-wrap items-center gap-2">
            {params.chip !== 'queue' ? (
              <span
                data-testid="return-window-tag"
                className="inline-flex min-h-8 items-center gap-1 rounded-full bg-primary-soft pl-3 text-xs font-semibold text-primary-ink"
              >
                {t('window', { label: chipText(params.chip) })}
                <Link
                  href={returnHref(params, { chip: 'queue' })}
                  aria-label={t('removeWindow', { label: chipText(params.chip) })}
                  className="inline-flex size-8 items-center justify-center rounded-full hover:bg-primary-soft"
                >
                  <span aria-hidden="true">×</span>
                </Link>
              </span>
            ) : null}
            {hasReturnFilters(params) ? (
              <Button asChild variant="link" className="max-desk:min-h-11">
                <Link href={clearReturnFiltersHref(params)}>{t('clearFilters')}</Link>
              </Button>
            ) : null}
            <p
              className="ml-auto text-xs text-muted-foreground"
              data-testid="return-summary"
              aria-live="polite"
            >
              {t('summary.text', {
                label: params.chip === 'queue' ? t('summary.queue') : chipText(params.chip),
                count: total,
              })}
            </p>
          </div>
        ) : null}

        {emptyState ??
          (isQueue ? (
            inline ? (
              <div className="grid gap-4 desk:grid-cols-[minmax(0,1fr)_minmax(320px,400px)]">
                {list}
                {selected ? (
                  <aside
                    aria-label={t('panel.region')}
                    className="sticky top-4 max-h-[calc(100vh-2rem)] self-start overflow-y-auto rounded-xl border bg-card p-4"
                  >
                    <ReturnPanelBody
                      key={selected.id}
                      row={selected}
                      today={today}
                      canWrite={canWrite}
                      canSchedule={scheduleOptions !== null}
                      onSchedule={() => actions.onSchedule(selected)}
                      canSell={saleOptions !== null}
                      onSell={() => {
                        setSellDone(false)
                        setSelling(selected)
                      }}
                      focus={focus}
                      showHeader
                    />
                  </aside>
                ) : null}
              </div>
            ) : (
              list
            )
          ) : (
            <ReturnBoard
              visible={visible}
              q={params.q}
              counts={counts}
              menu={menu}
              onMenuChange={setMenu}
              actions={actions}
              inactiveOpen={inactiveOpen}
              onInactiveOpenChange={setInactiveOpen}
            />
          ))}

        {pagination}
      </div>

      {!inline && chosen ? (
        <ReturnPanel
          row={chosen}
          today={today}
          canWrite={canWrite}
          canSchedule={scheduleOptions !== null}
          onSchedule={() => actions.onSchedule(chosen)}
          canSell={saleOptions !== null}
          onSell={() => {
            setSellDone(false)
            setSelling(chosen)
          }}
          focus={focus}
          onClose={() => setSelectedId(null)}
        />
      ) : null}

      {selling && saleOptions ? (
        <NewSalePanel
          options={saleOptions}
          patient={label(selling)}
          serviceId={selling.endedPackageServiceId ?? undefined}
          onClose={() => setSelling(null)}
          onRegistered={() => {
            setSelling(null)
            setSellDone(true)
            // A venda nova tira o selo de "Pacote terminado" na próxima leitura.
            router.refresh()
          }}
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
