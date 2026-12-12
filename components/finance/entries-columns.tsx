'use client'
// As colunas A receber e A pagar (doc 12 §48): atenção primeiro, depois o que vence e o que já
// foi recebido ou pago.
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { RowMenu } from '@/components/layout/RowMenu'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { dueLabel } from '@/lib/finance/due-label'
import { entryMenu, type MenuItem, type MenuPermissions } from '@/lib/finance/menu'
import type { EntryKind } from '@/lib/finance/schema'
import { entryState, monthOf } from '@/lib/finance/status'
import {
  signedCents,
  type Column,
  type EarlierOverdue,
  type FinanceEntry,
} from '@/lib/finance/view'
import {
  money,
  shortDay,
  useAuthorshipText,
  useFinanceText,
  type CategoryOption,
  type Money,
} from './shared'

export type EntryActions = {
  can: MenuPermissions
  /** Prazo da clínica para voltar um recebimento a pendente; o Administrador reabre sempre. */
  reopen: { days: number; admin: boolean }
  onEdit: (entry: FinanceEntry) => void
  onMarkPaid: (entry: FinanceEntry) => void
  onDelete: (entry: FinanceEntry) => void
  onReopen: (entry: FinanceEntry) => void
  onChargeWhatsApp: (entry: FinanceEntry) => void
  onViewSale: (entry: FinanceEntry) => void
}

function EntryItem({
  entry,
  category,
  today,
  money: format,
  actions,
}: {
  entry: FinanceEntry
  category: CategoryOption | undefined
  today: string
  money: Money
  actions: EntryActions
}) {
  const t = useTranslations('finance')
  const { categoryLabel } = useFinanceText()
  const { paid: paidBy } = useAuthorshipText()(entry)
  const [menu, setMenu] = useState(false)
  const income = entry.kind === 'income'
  const state = entryState(entry, today)
  const who = entry.patientName ?? entry.supplierName
  const name = who ?? entry.description
  const date = shortDay(
    state === 'paid' ? (entry.paidDay ?? entry.dueDate) : entry.dueDate,
    format.locale,
  )
  // Pendente: "Vencido há 9 dias · 01/03"; a mais de 30 dias, só a data.
  const due = dueLabel(entry.dueDate, today)
  const when =
    state === 'paid'
      ? t(income ? 'item.receivedOn' : 'item.paidOn', { date })
      : due.kind === 'date'
        ? t('item.upcoming', { date })
        : `${t('item.dueBadge', { kind: due.kind, days: due.days })} · ${date}`
  const details = [
    who ? entry.description : null,
    category ? categoryLabel(category) : null,
    entry.installmentNumber
      ? t('item.installment', { n: entry.installmentNumber, total: entry.installmentCount ?? 0 })
      : entry.recurrenceKind === 'fixed'
        ? entry.recurrenceInterval
          ? t('item.fixedEvery', { interval: entry.recurrenceInterval })
          : t('item.fixed')
        : null,
  ].filter(Boolean)
  const canPay = actions.can.edit && state !== 'paid'
  // A ficha do paciente ainda não existe: abre a lista já filtrada pelo nome.
  const patientHref = entry.patientName
    ? `/pacientes?q=${encodeURIComponent(entry.patientName)}`
    : '/pacientes'
  const items = entryMenu(
    {
      kind: entry.kind,
      status: entry.status,
      dueDate: entry.dueDate,
      patientId: entry.patientId,
      saleId: entry.saleId,
    },
    // Parcela de venda não se elimina aqui: some pelo ajuste ou pelo cancelamento da venda.
    { ...actions.can, delete: actions.can.delete && entry.saleId === null },
    today,
  )
  const sincePaid = entry.paidDay ? dueLabel(entry.paidDay, today) : null
  const reopenClosed =
    !actions.reopen.admin && sincePaid?.kind === 'overdue' && sincePaid.days > actions.reopen.days

  const render = (menuItem: MenuItem) => {
    switch (menuItem) {
      case 'markPaid':
        return (
          <DropdownMenuItem key={menuItem} onSelect={() => actions.onMarkPaid(entry)}>
            {t(income ? 'item.confirmReceipt' : 'item.confirmPayment')}
          </DropdownMenuItem>
        )
      case 'edit':
        return (
          <DropdownMenuItem key={menuItem} onSelect={() => actions.onEdit(entry)}>
            {t('item.edit')}
          </DropdownMenuItem>
        )
      case 'chargeWhatsApp':
        return (
          <DropdownMenuItem key={menuItem} onSelect={() => actions.onChargeWhatsApp(entry)}>
            {t('item.chargeWhatsApp')}
          </DropdownMenuItem>
        )
      case 'viewPatient':
        return (
          <DropdownMenuItem key={menuItem} asChild>
            <Link href={patientHref}>{t('item.viewPatient')}</Link>
          </DropdownMenuItem>
        )
      case 'viewSale':
        return (
          <DropdownMenuItem key={menuItem} onSelect={() => actions.onViewSale(entry)}>
            {t('item.viewSale')}
          </DropdownMenuItem>
        )
      case 'receipt':
        return (
          <DropdownMenuItem key={menuItem} asChild>
            <Link href={`/financeiro/recibo/${entry.id}`}>{t('item.receipt')}</Link>
          </DropdownMenuItem>
        )
      case 'reopen':
        return reopenClosed ? (
          <div key={menuItem}>
            <DropdownMenuItem disabled>{t('item.reopen')}</DropdownMenuItem>
            <p className="max-w-56 px-2 pb-1.5 text-xs text-muted-foreground">
              {t('reopen.windowClosed', { days: actions.reopen.days })}
            </p>
          </div>
        ) : (
          <DropdownMenuItem key={menuItem} onSelect={() => actions.onReopen(entry)}>
            {t('item.reopen')}
          </DropdownMenuItem>
        )
      case 'delete':
        return (
          <DropdownMenuItem
            key={menuItem}
            variant="destructive"
            onSelect={() => actions.onDelete(entry)}
          >
            {t('item.delete')}
          </DropdownMenuItem>
        )
    }
  }

  return (
    <li className="flex flex-col gap-2 rounded-lg border bg-card p-3" data-testid="finance-entry">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold break-words text-ink">{name}</p>
          <p className="text-xs break-words text-muted-foreground">{details.join(' · ')}</p>
        </div>
        <p className="flex-none font-bold whitespace-nowrap text-ink">
          {money(signedCents(entry.kind, entry.amountCents), format)}
        </p>
      </div>
      {paidBy ? (
        <p className="text-xs break-words text-muted-foreground" data-testid="entry-paid-by">
          {paidBy}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2 text-xs">
          {state === 'paid' ? (
            <Badge variant="ok">{t(income ? 'item.received' : 'item.paid')}</Badge>
          ) : null}
          <span
            className={
              state === 'overdue'
                ? 'font-semibold text-danger'
                : state === 'due_today'
                  ? 'font-semibold text-warn'
                  : 'text-muted-foreground'
            }
          >
            {when}
          </span>
        </span>
        <span className="flex items-center gap-2">
          {canPay ? (
            <Button
              type="button"
              variant="outline"
              className="max-desk:min-h-11"
              onClick={() => actions.onMarkPaid(entry)}
            >
              {t(income ? 'item.markReceived' : 'item.markPaid')}
            </Button>
          ) : null}
          {items.length > 0 ? (
            <RowMenu
              label={t('item.menu', { name })}
              testId="entry-menu"
              open={menu}
              onOpenChange={setMenu}
            >
              {items.map(render)}
            </RowMenu>
          ) : null}
        </span>
      </div>
    </li>
  )
}

export function EntriesColumn({
  kind,
  column,
  earlier,
  categories,
  today,
  money: format,
  actions,
  filtered,
}: {
  kind: EntryKind
  column: Column
  /** O que ficou vencido antes do mês mostrado (do mês inteiro, sem os filtros). */
  earlier: EarlierOverdue | undefined
  categories: CategoryOption[]
  today: string
  money: Money
  actions: EntryActions
  filtered: boolean
}) {
  const t = useTranslations('finance')
  const income = kind === 'income'
  const byId = new Map(categories.map((c) => [c.id, c]))
  const title = t(income ? 'columns.income' : 'columns.expense')
  type TabValue = 'attention' | 'upcoming' | 'paid'
  // Abre na primeira aba com lançamentos, só na montagem (a tela remonta ao mudar de mês).
  // Coluna vazia na montagem não fixa aba: o primeiro lançamento criado já aparece.
  const first: TabValue = column.attention.length
    ? 'attention'
    : column.upcoming.length
      ? 'upcoming'
      : 'paid'
  const [chosen, setTab] = useState<TabValue | null>(column.count === 0 ? null : first)
  const tab = chosen ?? first

  const list = (label: string, entries: FinanceEntry[]) => (
    <ul aria-label={`${title}: ${label}`} className="flex flex-col gap-2">
      {entries.map((entry) => (
        <EntryItem
          key={entry.id}
          entry={entry}
          category={byId.get(entry.categoryId)}
          today={today}
          money={format}
          actions={actions}
        />
      ))}
    </ul>
  )

  const tabs: { value: TabValue; label: string; entries: FinanceEntry[]; cents: number }[] = [
    {
      value: 'attention',
      label: t('columns.tabOverdue'),
      entries: column.attention,
      cents: column.attentionCents,
    },
    {
      value: 'upcoming',
      label: t('columns.tabUpcoming'),
      entries: column.upcoming,
      cents: column.upcomingCents,
    },
    {
      value: 'paid',
      label: t(income ? 'columns.tabReceived' : 'columns.tabPaid'),
      entries: column.paid,
      cents: column.paidCents,
    },
  ]

  return (
    <Card className="min-w-0 gap-4 px-[18px] py-4 max-tab:px-3.5">
      <section aria-label={title} data-testid={`column-${kind}`} className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[1.1em] font-semibold text-ink">{title}</h2>
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {column.upToDate ? <Badge variant="ok">{t('columns.upToDate')}</Badge> : null}
            {t('columns.open', { amount: money(signedCents(kind, column.openCents), format) })}
          </p>
        </div>
        {earlier ? (
          <Alert variant="danger" data-testid="earlier-overdue">
            <Link
              href={`/financeiro/lancamentos?mes=${monthOf(earlier.oldestDue)}`}
              className="underline underline-offset-4"
            >
              {t('columns.earlierOverdue', {
                count: earlier.count,
                amount: money(earlier.totalCents, format),
              })}
            </Link>
          </Alert>
        ) : null}
        {column.count === 0 ? (
          <p className="py-4 text-center text-muted-foreground">
            {filtered
              ? t('columns.noResults')
              : t(income ? 'columns.emptyIncome' : 'columns.emptyExpense')}
          </p>
        ) : (
          <Tabs value={tab} onValueChange={(v) => setTab(v as TabValue)}>
            <TabsList variant="default" className="h-auto w-full">
              {tabs.map(({ value, label, entries, cents }) => (
                <TabsTrigger
                  key={value}
                  value={value}
                  data-testid={`tab-${kind}-${value}`}
                  className="h-auto flex-1 flex-col gap-0 px-1 text-center whitespace-normal"
                >
                  <span>{label}</span>
                  <span className="text-xs font-normal">
                    {entries.length} · {money(signedCents(kind, cents), format)}
                  </span>
                </TabsTrigger>
              ))}
            </TabsList>
            {tabs.map(({ value, label, entries }) => (
              <TabsContent key={value} value={value} className="flex flex-col gap-2">
                {value === 'attention' && column.dueTodayCount > 0 ? (
                  <p data-testid="due-today-note" className="text-xs text-muted-foreground">
                    {t('columns.dueToday', { count: column.dueTodayCount })}
                  </p>
                ) : null}
                {entries.length === 0 ? (
                  <p className="py-4 text-center text-muted-foreground">{t('columns.tabEmpty')}</p>
                ) : (
                  list(label, entries)
                )}
              </TabsContent>
            ))}
          </Tabs>
        )}
      </section>
    </Card>
  )
}
