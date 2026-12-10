'use client'
// Aba "Financeiro": o lançamento do próprio atendimento, com as mesmas ações e a mesma autoria da
// tela de lançamentos. Quem não vê valores recebe só a explicação.
import { useTranslations } from 'next-intl'
import { useCallback } from 'react'
import { fullDay, money, useAuthorshipText } from '@/components/finance/shared'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { AppointmentDetail } from '@/lib/agenda/detail'
import { entryState } from '@/lib/finance/status'
import type { FinanceEntry } from '@/lib/finance/view'
import type { Open } from '.'

/** "Vence hoje", "Venceu em…", "Vence em…" ou "Recebido em…". */
export function useDueText() {
  const t = useTranslations('agenda.panel.finance')
  return useCallback(
    (entry: FinanceEntry, { today, money: format }: AppointmentDetail) => {
      const state = entryState(entry, today)
      if (state === 'due_today') return t('dueToday')
      const day = state === 'paid' ? (entry.paidDay ?? entry.dueDate) : entry.dueDate
      const key = state === 'paid' ? 'paidOn' : state === 'overdue' ? 'overdue' : 'due'
      return t(key, { date: fullDay(day, format.locale) })
    },
    [t],
  )
}

export function FinanceTab({
  detail,
  onOpen,
}: {
  detail: AppointmentDetail
  onOpen: (open: Open) => void
}) {
  const t = useTranslations('agenda.panel')
  const authorshipOf = useAuthorshipText()
  const dueText = useDueText()
  const { entry } = detail
  const sale = detail.saleId && detail.can.viewSale

  if (!entry) {
    const reason = !detail.seeMoney
      ? 'hidden'
      : detail.chargeKind === 'courtesy'
        ? 'courtesy'
        : detail.saleId
          ? 'sale'
          : detail.status === 'cancelled'
            ? 'cancelled'
            : 'none'
    return (
      <div className="flex flex-col items-start gap-3" data-testid="appointment-finance">
        <p className="text-muted-foreground">{t(`finance.${reason}`)}</p>
        {sale ? (
          <Button type="button" variant="outline" onClick={() => onOpen('sale')}>
            {t('finance.viewSale')}
          </Button>
        ) : null}
      </div>
    )
  }

  const history = authorshipOf(entry)
  const paid = entry.status === 'paid'
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="appointment-finance">
      {!paid && detail.status === 'cancelled' ? (
        <Alert variant="warn">
          {t(detail.lateCancel ? 'finance.lateCancelledPending' : 'finance.cancelledPending')}
        </Alert>
      ) : null}
      <div className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-3.5">
        {detail.parts.length > 1 ? (
          <p className="text-xs font-bold text-ink" data-testid="finance-part">
            {t(`finance.parts.${detail.parts[0].part}`)}
          </p>
        ) : null}
        <p className="text-sm break-words text-muted-foreground">{entry.description}</p>
        <p className="flex flex-wrap items-center gap-2">
          <strong className="text-[1.4em] text-ink">
            {money(entry.amountCents, detail.money)}
          </strong>
          <Badge>{t(entry.status)}</Badge>
        </p>
        <p className="text-sm">{dueText(entry, detail)}</p>
        {history.created ? (
          <p className="text-xs break-words text-muted-foreground">{history.created}</p>
        ) : null}
        {history.paid ? (
          <p className="text-xs break-words text-muted-foreground">{history.paid}</p>
        ) : null}
        {!paid && detail.can.receive && detail.finance ? (
          <Button type="button" className="w-full" onClick={() => onOpen('pay')}>
            {t('receive', { amount: money(entry.amountCents, detail.money) })}
          </Button>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {detail.can.receive && detail.finance ? (
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 max-desk:min-h-11"
              onClick={() => onOpen('entry')}
            >
              {t('finance.editEntry')}
            </Button>
          ) : null}
          {paid && detail.can.reopen ? (
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 max-desk:min-h-11"
              onClick={() => onOpen('reopen')}
            >
              {t('finance.reopen')}
            </Button>
          ) : null}
          {sale ? (
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 max-desk:min-h-11"
              onClick={() => onOpen('sale')}
            >
              {t('finance.viewSale')}
            </Button>
          ) : null}
        </div>
      </div>
      {detail.parts.slice(1).map(({ part, entry: other }) => (
        <div
          key={other.id}
          className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-3.5"
          data-testid="finance-part"
        >
          <p className="text-xs font-bold text-ink">{t(`finance.parts.${part}`)}</p>
          <p className="flex flex-wrap items-center gap-2">
            <strong className="text-[1.4em] text-ink">
              {money(other.amountCents, detail.money)}
            </strong>
            <Badge>{t(other.status)}</Badge>
          </p>
          <p className="text-sm">{dueText(other, detail)}</p>
        </div>
      ))}
    </div>
  )
}
