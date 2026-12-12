'use client'
// Financeiro › Lançamentos (doc 12 §7 e §48): mês, três cartões, busca, filtro, ordem e as duas
// colunas. Os cartões são do mês inteiro; busca e filtro valem para as listas.
import { ChevronLeftIcon, ChevronRightIcon, SearchIcon } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useRef, useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { PageHeader } from '@/components/layout/PageHeader'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { formatCivilDate } from '@/lib/dates'
import { deleteEntry, getEntryContact } from '@/lib/finance/actions'
import type { MenuPermissions } from '@/lib/finance/menu'
import type { EntryKind } from '@/lib/finance/schema'
import { monthOf, shiftMonth } from '@/lib/finance/status'
import { waLink } from '@/lib/finance/wa-link'
import {
  buildColumn,
  filterEntries,
  type EarlierOverdue,
  type FinanceEntry,
  type SortOrder,
} from '@/lib/finance/view'
import { EntriesColumn, type EntryActions } from './entries-columns'
import { EntryPanel } from './entry-panel'
import { MarkPaidPanel } from './mark-paid-panel'
import { ReopenDialog } from './reopen-dialog'
import { SaleSummaryPanel } from './sale-summary-panel'
import {
  fullDay,
  money,
  useFinanceText,
  type CategoryOption,
  type MethodOption,
  type Money,
} from './shared'

export type MonthSummary = {
  receivableCents: number
  payableCents: number
  resultCents: number
  overdueReceivableCents: number
  overduePayableCents: number
}

type Open =
  | { panel: 'entry'; kind: EntryKind; entry: FinanceEntry | null }
  | { panel: 'pay'; entry: FinanceEntry }
  | { panel: 'delete'; entry: FinanceEntry }
  | { panel: 'reopen'; entry: FinanceEntry }
  | { panel: 'sale'; saleId: string }
  | null

const href = (month: string) => `/financeiro/lancamentos?mes=${month}`

function DeleteDialog({
  entry,
  money: format,
  onClose,
}: {
  entry: FinanceEntry
  money: Money
  onClose: () => void
}) {
  const t = useTranslations('finance')
  const { message } = useFinanceText()
  const clinic = useRenderedClinic()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const remove = () =>
    startTransition(async () => {
      const result = await deleteEntry(clinic, entry.id)
      if (result.ok) onClose()
      else setError(result.error)
    })
  return (
    <CenterDialog
      title={t('remove.title')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('remove.cancel')}
          </Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={remove}>
            {t('remove.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <Alert variant="danger">{message(error)}</Alert> : null}
        <p className="break-words">
          {t('remove.text', {
            name: entry.description,
            amount: money(entry.amountCents, format),
          })}
        </p>
      </div>
    </CenterDialog>
  )
}

export function FinanceView({
  month,
  today,
  entries,
  earlierOverdue,
  summary,
  categories,
  methods,
  money: format,
  clinicName,
  can,
  reopen,
}: {
  month: string
  today: string
  entries: FinanceEntry[]
  earlierOverdue: Partial<Record<EntryKind, EarlierOverdue>>
  summary: MonthSummary
  categories: CategoryOption[]
  methods: MethodOption[]
  money: Money
  clinicName: string
  can: MenuPermissions & { create: boolean; viewPatients: boolean }
  reopen: EntryActions['reopen']
}) {
  const t = useTranslations('finance')
  const { categoryLabel, message } = useFinanceText()
  const clinic = useRenderedClinic()
  const [notice, setNotice] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [order, setOrder] = useState<SortOrder>('asc')
  const [open, setOpen] = useState<Open>(null)
  const close = () => setOpen(null)

  const filtered = filterEntries(entries, { query, categoryId })
  const monthTitle = formatCivilDate(month, format.locale, 'monthYear')
  // Vencidos do mês inteiro, sem o filtro da tela.
  const overdue = (kind: EntryKind) => buildColumn(entries, kind, today, 'asc').overdueCount

  /**
   * Cobrar pelo WhatsApp. O navegador só deixa abrir uma aba num clique, e não depois de um
   * "await": por isso a aba abre em branco AGORA, no clique, e o endereço é posto quando o
   * contato chega (ou a aba fecha, se falhar). O vínculo com esta página é cortado logo na
   * abertura (equivale ao "noopener", que não dá para usar aqui porque devolveria null).
   */
  // Cobrança em andamento: um segundo clique antes da resposta não abre outra aba.
  const charging = useRef(false)
  const chargeWhatsApp = (entry: FinanceEntry) => {
    if (charging.current) return
    setNotice(null)
    const tab = window.open('', '_blank')
    if (!tab) {
      setNotice('popupBlocked')
      return
    }
    tab.opener = null
    charging.current = true
    void (async () => {
      try {
        const contact = await getEntryContact(clinic, entry.id)
        if (!contact.ok) {
          tab.close()
          setNotice(contact.error)
          return
        }
        // Carregado só aqui: os dois idiomas do texto não pesam na tela principal.
        const { chargeMessage } = await import('@/lib/finance/charge-message')
        const text = chargeMessage(
          {
            firstName: contact.firstName,
            clinicName,
            amount: money(entry.amountCents, format),
            dueDate: fullDay(entry.dueDate, format.locale),
          },
          format.locale,
        )
        tab.location.href = waLink(contact.phoneE164, text)
      } catch {
        tab.close()
        setNotice('generic')
      } finally {
        charging.current = false
      }
    })()
  }

  const actions: EntryActions = {
    can,
    reopen,
    onEdit: (entry) => setOpen({ panel: 'entry', kind: entry.kind, entry }),
    onMarkPaid: (entry) => setOpen({ panel: 'pay', entry }),
    onDelete: (entry) => setOpen({ panel: 'delete', entry }),
    onReopen: (entry) => setOpen({ panel: 'reopen', entry }),
    onChargeWhatsApp: chargeWhatsApp,
    onViewSale: (entry) => {
      if (entry.saleId) setOpen({ panel: 'sale', saleId: entry.saleId })
    },
  }

  const card = (testId: string, label: string, cents: number, note: string) => (
    <Card className="gap-1 px-[18px] py-4 max-tab:px-3.5" data-testid={testId}>
      <p className="text-xs font-bold text-muted-foreground">{label}</p>
      <p className="text-[1.6em] font-bold break-words text-ink">{money(cents, format)}</p>
      <p className="text-xs text-muted-foreground">{note}</p>
    </Card>
  )
  const overdueNote = (count: number, cents: number) =>
    count === 0
      ? t('cards.noOverdue')
      : t('cards.overdueDetail', { count, amount: money(cents, format) })

  return (
    <>
      <PageHeader
        breadcrumb={t('breadcrumb')}
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          can.create ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen({ panel: 'entry', kind: 'expense', entry: null })}
              >
                {t('newExpense')}
              </Button>
              <Button
                type="button"
                onClick={() => setOpen({ panel: 'entry', kind: 'income', entry: null })}
              >
                {t('newIncome')}
              </Button>
            </>
          ) : null
        }
      />

      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <Button asChild variant="outline" size="icon">
            <Link href={href(shiftMonth(month, -1))} aria-label={t('month.previous')}>
              <ChevronLeftIcon aria-hidden="true" />
            </Link>
          </Button>
          <h2
            className="min-w-40 text-center text-[1.1em] font-semibold first-letter:uppercase"
            data-testid="finance-month"
            aria-live="polite"
          >
            {monthTitle}
          </h2>
          <Button asChild variant="outline" size="icon">
            <Link href={href(shiftMonth(month, 1))} aria-label={t('month.next')}>
              <ChevronRightIcon aria-hidden="true" />
            </Link>
          </Button>
          {month === monthOf(today) ? null : (
            <Button asChild variant="link" className="max-desk:min-h-11">
              <Link href={href(monthOf(today))}>{t('month.current')}</Link>
            </Button>
          )}
        </div>

        <section aria-label={t('cards.label')} className="grid gap-3.5 tab:grid-cols-3">
          {card(
            'card-receivable',
            t('cards.receivable'),
            summary.receivableCents,
            overdueNote(overdue('income'), summary.overdueReceivableCents),
          )}
          {card(
            'card-payable',
            t('cards.payable'),
            summary.payableCents,
            overdueNote(overdue('expense'), summary.overduePayableCents),
          )}
          {card('card-result', t('cards.result'), summary.resultCents, t('cards.resultHint'))}
        </section>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-0 flex-1 basis-56 max-tab:basis-full">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={query}
              maxLength={120}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={t('filters.search')}
              placeholder={t('filters.search')}
              className="pl-9"
            />
          </div>
          <div className="w-60 max-w-full max-tab:w-full">
            <NativeSelect
              aria-label={t('filters.category')}
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              <NativeSelectOption value="">{t('filters.allCategories')}</NativeSelectOption>
              {categories.map((c) => (
                <NativeSelectOption key={c.id} value={c.id}>
                  {categoryLabel(c)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <Button
            type="button"
            variant="outline"
            className="max-desk:min-h-11"
            onClick={() => setOrder(order === 'asc' ? 'desc' : 'asc')}
          >
            {t(order === 'asc' ? 'filters.sortAsc' : 'filters.sortDesc')}
          </Button>
        </div>

        {notice ? (
          <Alert variant="danger" role="alert" data-testid="finance-notice">
            {message(notice)}
          </Alert>
        ) : null}

        <div className="grid items-start gap-3.5 desk:grid-cols-2">
          {(['income', 'expense'] as const).map((kind) => (
            <EntriesColumn
              key={`${kind}-${month}`}
              kind={kind}
              column={buildColumn(filtered, kind, today, order)}
              earlier={earlierOverdue[kind]}
              categories={categories}
              today={today}
              money={format}
              actions={actions}
              filtered={filtered.length !== entries.length}
            />
          ))}
        </div>
      </div>

      {open?.panel === 'entry' ? (
        <EntryPanel
          key={open.entry?.id ?? `new-${open.kind}`}
          kind={open.kind}
          entry={open.entry}
          categories={categories}
          methods={methods}
          today={today}
          money={format}
          canManageCategories={can.edit}
          canPickPatient={can.viewPatients}
          onViewSale={(saleId) => setOpen({ panel: 'sale', saleId })}
          onClose={close}
        />
      ) : null}
      {open?.panel === 'pay' ? (
        <MarkPaidPanel
          entry={open.entry}
          methods={methods}
          today={today}
          money={format}
          onClose={close}
        />
      ) : null}
      {open?.panel === 'reopen' ? (
        <ReopenDialog entry={open.entry} money={format} onClose={close} />
      ) : null}
      {open?.panel === 'sale' ? (
        <SaleSummaryPanel saleId={open.saleId} money={format} onClose={close} />
      ) : null}
      {open?.panel === 'delete' ? (
        <DeleteDialog entry={open.entry} money={format} onClose={close} />
      ) : null}
    </>
  )
}
