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
import type { EntryKind } from '@/lib/finance/schema'
import { entryState, monthOf } from '@/lib/finance/status'
import type { Column, EarlierOverdue, FinanceEntry } from '@/lib/finance/view'
import { money, shortDay, useFinanceText, type CategoryOption, type Money } from './shared'

export type EntryActions = {
  canEdit: boolean
  canDelete: boolean
  canViewPatients: boolean
  onEdit: (entry: FinanceEntry) => void
  onMarkPaid: (entry: FinanceEntry) => void
  onDelete: (entry: FinanceEntry) => void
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
  const [menu, setMenu] = useState(false)
  const income = entry.kind === 'income'
  const state = entryState(entry, today)
  const who = entry.patientName ?? entry.supplierName
  const name = who ?? entry.description
  const date = shortDay(
    state === 'paid' ? (entry.paidDay ?? entry.dueDate) : entry.dueDate,
    format.locale,
  )
  const when =
    state === 'paid'
      ? t(income ? 'item.receivedOn' : 'item.paidOn', { date })
      : state === 'overdue'
        ? t('item.overdue', { date })
        : state === 'due_today'
          ? t('item.dueToday', { date })
          : t('item.upcoming', { date })
  const details = [
    who ? entry.description : null,
    category ? categoryLabel(category) : null,
    entry.installmentNumber
      ? t('item.installment', { n: entry.installmentNumber, total: entry.installmentCount ?? 0 })
      : entry.recurrenceKind === 'fixed'
        ? t('item.fixed')
        : null,
  ].filter(Boolean)
  const canPay = actions.canEdit && state !== 'paid'
  const patientLink = entry.patientName && actions.canViewPatients
  const hasMenu = actions.canEdit || actions.canDelete || patientLink

  return (
    <li className="flex flex-col gap-2 rounded-lg border bg-card p-3" data-testid="finance-entry">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold break-words text-ink">{name}</p>
          <p className="text-xs break-words text-muted-foreground">{details.join(' · ')}</p>
        </div>
        <p className="flex-none font-bold whitespace-nowrap text-ink">
          {money(entry.amountCents, format)}
        </p>
      </div>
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
          {hasMenu ? (
            <RowMenu
              label={t('item.menu', { name })}
              testId="entry-menu"
              open={menu}
              onOpenChange={setMenu}
            >
              {canPay ? (
                <DropdownMenuItem onSelect={() => actions.onMarkPaid(entry)}>
                  {t(income ? 'item.confirmReceipt' : 'item.confirmPayment')}
                </DropdownMenuItem>
              ) : null}
              {actions.canEdit ? (
                <DropdownMenuItem onSelect={() => actions.onEdit(entry)}>
                  {t('item.edit')}
                </DropdownMenuItem>
              ) : null}
              {patientLink ? (
                // A ficha do paciente ainda não existe: abre a lista já filtrada pelo nome.
                <DropdownMenuItem asChild>
                  <Link href={`/pacientes?q=${encodeURIComponent(entry.patientName!)}`}>
                    {t('item.viewPatient')}
                  </Link>
                </DropdownMenuItem>
              ) : null}
              {actions.canDelete ? (
                <DropdownMenuItem variant="destructive" onSelect={() => actions.onDelete(entry)}>
                  {t('item.delete')}
                </DropdownMenuItem>
              ) : null}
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

  const group = (label: string, entries: FinanceEntry[], note?: string) =>
    entries.length === 0 ? null : (
      <div className="flex flex-col gap-2">
        <h3 className="text-xs font-bold text-muted-foreground uppercase">
          {label}
          {note ? <span className="font-normal normal-case"> — {note}</span> : null}
        </h3>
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
      </div>
    )

  return (
    <Card className="min-w-0 gap-4 px-[18px] py-4 max-tab:px-3.5">
      <section aria-label={title} data-testid={`column-${kind}`} className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[1.1em] font-semibold text-ink">{title}</h2>
          <p className="text-xs text-muted-foreground">
            {t('columns.open', { amount: money(column.openCents, format) })}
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
        ) : null}
        {group(
          t('columns.attention', { count: column.attention.length }),
          column.attention,
          column.dueTodayCount > 0
            ? t('columns.dueToday', { count: column.dueTodayCount })
            : undefined,
        )}
        {group(t('columns.upcoming'), column.upcoming)}
        {group(t(income ? 'columns.received' : 'columns.paid'), column.paid)}
      </section>
    </Card>
  )
}
