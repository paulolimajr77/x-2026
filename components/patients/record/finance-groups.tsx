'use client'
// Aba Financeiro da ficha (1.37b): faixas Vencidas, A vencer e Pagas. Cada linha mostra a descrição,
// o vencimento (ou o atraso, ou o recebimento) e o valor; clicar ou apertar Enter abre o lançamento.
// As pagas começam recolhidas, com a seta que gira (não é <details>).
import { ChevronDownIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import {
  financeLineLabel,
  groupFinanceRows,
  type FinanceEntryRow,
  type FinanceGroupKey,
} from '@/lib/patients/finance-groups'

// Os testids antigos dos grupos continuam valendo: nenhum é renomeado.
const TEST_ID: Record<FinanceGroupKey, string> = {
  overdue: 'group-overdueTitle',
  upcoming: 'group-upcomingTitle',
  paid: 'group-settledTitle',
}

const DOT: Record<FinanceGroupKey, string> = {
  overdue: 'bg-danger',
  upcoming: 'bg-warn',
  paid: 'bg-ok',
}

export function FinanceGroups({
  rows,
  today,
  totals,
  counts,
  openRow,
}: {
  rows: FinanceEntryRow[]
  /** Dia civil da clínica ('AAAA-MM-DD'), para contar o atraso. */
  today: string
  totals: Partial<Record<FinanceGroupKey, string>>
  /** Contagem do banco inteiro (a lista pode vir cortada). */
  counts: Partial<Record<FinanceGroupKey, number>>
  /** Sem permissão a linha não abre: null. */
  openRow: ((id: string) => void) | null
}) {
  const t = useTranslations('patients')
  const [paidOpen, setPaidOpen] = useState(false)
  const paidListId = useId()
  const groups = groupFinanceRows(rows, today)

  if (groups.length === 0) {
    return <p className="border-t p-4 text-sm text-muted-foreground">{t('record.noEntries')}</p>
  }

  const heading = (key: FinanceGroupKey) => (
    <>
      <span className={`size-2 flex-none rounded-full ${DOT[key]}`} aria-hidden="true" />
      <span className="min-w-0 break-words">
        {key === 'overdue'
          ? t('record.overdueTitle')
          : key === 'upcoming'
            ? t('record.upcomingTitle')
            : t('record.paidTitle')}{' '}
        · {counts[key] ?? groups.find((g) => g.key === key)?.rows.length ?? 0}
      </span>
    </>
  )

  return (
    <div className="flex flex-col gap-4 p-4 max-tab:p-3">
      {groups.map((group) => {
        const total = totals[group.key]
        const list =
          group.key === 'paid' && !paidOpen ? null : (
            <ul
              id={group.key === 'paid' ? paidListId : undefined}
              className="flex flex-col"
              aria-label={t(
                group.key === 'overdue'
                  ? 'record.overdueTitle'
                  : group.key === 'upcoming'
                    ? 'record.upcomingTitle'
                    : 'record.paidTitle',
              )}
            >
              {group.rows.map((row) => (
                <FinanceLine key={row.id} row={row} today={today} openRow={openRow} />
              ))}
            </ul>
          )

        return (
          <section key={group.key} className="flex flex-col gap-2" data-testid={TEST_ID[group.key]}>
            {group.key === 'paid' ? (
              <h2 className="text-sm font-bold text-ink">
                <button
                  type="button"
                  aria-expanded={paidOpen}
                  aria-controls={paidOpen ? paidListId : undefined}
                  onClick={() => setPaidOpen(!paidOpen)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-desk:min-h-11"
                >
                  <span className="flex min-w-0 items-center gap-2">{heading(group.key)}</span>
                  <span className="flex flex-none items-center gap-2">
                    {total ? (
                      <span className="text-sm font-bold text-ink" data-testid="group-total">
                        {total}
                      </span>
                    ) : null}
                    <ChevronDownIcon
                      aria-hidden="true"
                      className={`size-4 flex-none transition-transform ${paidOpen ? 'rotate-180' : ''}`}
                    />
                  </span>
                </button>
              </h2>
            ) : (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2">
                <h2 className="flex min-w-0 items-center gap-2 text-sm font-bold text-ink">
                  {heading(group.key)}
                </h2>
                {total ? (
                  <span className="flex-none text-sm font-bold text-ink" data-testid="group-total">
                    {total}
                  </span>
                ) : null}
              </div>
            )}
            {list}
          </section>
        )
      })}
    </div>
  )
}

function FinanceLine({
  row,
  today,
  openRow,
}: {
  row: FinanceEntryRow
  today: string
  openRow: ((id: string) => void) | null
}) {
  const t = useTranslations('patients')
  const tf = useTranslations('finance')
  const info = financeLineLabel(row, today)
  // Vencida: o atraso no lugar do vencimento. Paga: o vencimento e o recebimento.
  const when =
    info.kind === 'overdue'
      ? tf('item.dueBadge', { kind: 'overdue', days: info.days })
      : info.kind === 'received'
        ? `${t('record.dueOn', { date: row.due })} · ${t('record.receivedOn', { date: info.date })}`
        : t('record.dueOn', { date: row.due })
  // Vencida: barra de 3 px à esquerda na cor de atenção.
  const classes = [
    'flex items-start justify-between gap-3 border-t px-4 py-3 max-tab:px-3',
    openRow
      ? 'cursor-pointer hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2'
      : '',
    info.kind === 'overdue' ? 'border-l-[3px] border-l-warn' : '',
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <li>
      <div
        data-testid="record-row"
        className={classes}
        {...(openRow
          ? {
              role: 'button',
              tabIndex: 0,
              'aria-label': t('record.openRow', { what: `${row.description} · ${row.amount}` }),
              onClick: (event: React.MouseEvent<HTMLDivElement>) => {
                // O foco volta para esta linha quando o painel fechar.
                event.currentTarget.focus()
                openRow(row.id)
              },
              onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
                if (event.key !== 'Enter') return
                // Sem isto, o mesmo Enter aperta o botão que recebe o foco no painel.
                event.preventDefault()
                openRow(row.id)
              },
            }
          : {})}
      >
        <div className="min-w-0">
          <p className="font-bold break-words text-ink">
            {row.description}
            {row.single ? ` ${t('record.singleVisit')}` : ''}
          </p>
          <p
            className={
              info.kind === 'overdue'
                ? 'text-xs font-semibold text-warn'
                : 'text-xs text-muted-foreground'
            }
          >
            {when}
          </p>
        </div>
        <p className="flex-none font-bold whitespace-nowrap text-ink">{row.amount}</p>
      </div>
    </li>
  )
}
