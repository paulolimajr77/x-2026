'use client'
// As abas da ficha (Atendimentos, Financeiro, Vendas): a lista de cada uma e o painel da linha
// aberta, por cima da ficha.
import { PrinterIcon } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { AppointmentPanel } from '@/components/agenda/appointment-panel'
import { EntryLauncher } from '@/components/finance/entry-launcher'
import type { Money } from '@/components/finance/shared'
import { SalePanel } from '@/components/sales/sale-panel'
import type { SalesRow } from '@/components/sales/sales-table'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'
import type { FinanceEntryRow, FinanceGroupKey } from '@/lib/patients/finance-groups'
import type { PatientRecordTab } from '@/lib/patients/record'
import { BulkBar } from './bulk-bar'
import { FinanceGroups } from './finance-groups'
import { ActionsMenu } from './record-actions'
import { recordLabel } from './record-facts'
import { RecordTabCard } from './tab-card'

export type RecordRow = {
  id: string
  cells: string[]
  status: string
  hint?: string
  reason?: string
  /** Só nas Agendadas futuras (1.42-j): a versão que a tela viu, para o lote conferir. */
  bulk?: { updatedAt: string }
}

/** O que cada aba abre ao tocar na linha (1.29); sem permissão, a linha não abre. */
export type RecordOpening = {
  appointments: boolean
  /** Seleção em lote na aba Atendimentos; nulo/ausente = sem permissão de desmarcar nem excluir. */
  bulk?: { canCancel: boolean; canDelete: boolean } | null
  finance: boolean
  sales: {
    rows: Record<string, SalesRow>
    timezone: string
    showMoney: boolean
    format: Money
    canEdit: boolean
    canCancel: boolean
    scheduleOptions: ScheduleOptions | null
  } | null
}

const STATUS_VARIANT: Record<string, 'brand' | 'ok' | 'warn' | 'danger' | 'neutral'> = {
  scheduled: 'brand',
  done: 'ok',
  paid: 'ok',
  active: 'ok',
  sale_paid: 'ok',
  sale_open: 'warn',
  sale_cancelled: 'neutral',
  sale_no_charge: 'neutral',
  pending: 'warn',
  no_show: 'danger',
  late_cancelled: 'danger',
  overdue: 'danger',
}

export function RecordTabs({
  patientId,
  tabs,
  tab,
  total,
  totals,
  counts,
  rows,
  financeRows,
  today,
  order,
  tabAction,
  notice,
  opening,
}: {
  patientId: string
  tabs: PatientRecordTab[]
  tab: PatientRecordTab
  total: number | null
  totals: Partial<Record<FinanceGroupKey, string>>
  counts: Partial<Record<FinanceGroupKey, number>>
  rows: RecordRow[]
  financeRows: FinanceEntryRow[]
  today: string
  order: 'asc' | 'desc'
  tabAction: React.ReactNode
  notice: string | null
  opening: RecordOpening
}) {
  const t = useTranslations('patients')
  const ts = useTranslations('shell')
  const router = useRouter()
  const label = (key: string) => recordLabel(t, key)
  // Linha aberta: o painel do atendimento, do lançamento ou da venda, por cima da ficha.
  const [opened, setOpened] = useState<string | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const bulk = tab === 'appointments' ? (opening.bulk ?? null) : null
  const futureRows = bulk ? rows.filter((row) => row.bulk) : []
  const chosen = futureRows.filter((row) => selected.has(row.id))
  const toggle = (id: string, on: boolean) =>
    setSelected((now) => {
      const next = new Set(now)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const canOpen =
    tab === 'appointments'
      ? opening.appointments
      : tab === 'finance'
        ? opening.finance
        : tab === 'sales'
          ? opening.sales !== null
          : false
  const closeOpened = () => {
    setOpened(null)
    router.refresh()
  }

  // No celular, os cartões dos atendimentos têm a data como título e os valores à direita. As
  // regras de .table-cards ficam fora das camadas do Tailwind: por isso o "!".
  const titleCell = 'font-bold text-ink max-tab:block! max-tab:before:hidden!'
  const valueCell =
    'max-tab:grid-cols-[auto_minmax(0,1fr)]! max-tab:text-right! max-tab:before:font-normal! max-tab:*:justify-self-end!'

  function table(name: string, heads: string[], list: RecordRow[]) {
    // No celular, a primeira coluna é o título do cartão (a data, em Atendimentos e em Vendas).
    const titleFirst = heads[0] === 'colDate' || heads[0] === 'colSold'
    const selectable = bulk !== null && futureRows.length > 0
    if (list.length === 0)
      return <p className={titleFirst ? 'border-t p-4 text-sm' : 'text-sm'}>{label('empty')}</p>
    return (
      <>
        {selectable ? (
          <label className="flex min-h-11 items-center gap-2 px-4 py-2 text-sm">
            <Checkbox
              data-testid="record-select-all-future"
              checked={chosen.length === futureRows.length}
              onCheckedChange={(on) =>
                setSelected(on === true ? new Set(futureRows.map((r) => r.id)) : new Set())
              }
            />
            {t('record.bulk.selectAllFuture')}
          </label>
        ) : null}
        <Table className="table-cards" aria-label={name}>
          <TableHeader>
            <TableRow>
              {selectable ? (
                <TableHead className="w-12">
                  <span className="sr-only">{t('record.bulk.selectRow')}</span>
                </TableHead>
              ) : null}
              {heads.map((head) => {
                const sortable = head === 'colDate' || head === 'colSold'
                return (
                  <TableHead
                    key={head}
                    aria-sort={
                      sortable ? (order === 'asc' ? 'ascending' : 'descending') : undefined
                    }
                  >
                    {sortable ? (
                      <Link
                        href={`/pacientes/${patientId}?aba=${head === 'colSold' ? 'sales' : 'appointments'}&ordem=${order === 'asc' ? 'desc' : 'asc'}`}
                        className="underline"
                      >
                        {label(head)} <span aria-hidden="true">{order === 'asc' ? '↑' : '↓'}</span>
                      </Link>
                    ) : (
                      label(head)
                    )}
                  </TableHead>
                )
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((row) => (
              <TableRow
                key={row.id}
                data-testid="record-row"
                {...(canOpen
                  ? {
                      tabIndex: 0,
                      'aria-label': t('record.openRow', { what: row.cells.join(' · ') }),
                      className:
                        'cursor-pointer hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2',
                      onClick: () => setOpened(row.id),
                      onKeyDown: (event: React.KeyboardEvent) => {
                        if (event.key !== 'Enter') return
                        // Sem isto, o mesmo Enter "aperta" o botão que recebe o foco no painel
                        // aberto (o fechar) e o painel fecha na hora.
                        event.preventDefault()
                        setOpened(row.id)
                      },
                    }
                  : {})}
              >
                {selectable ? (
                  <TableCell className="max-tab:block! max-tab:before:hidden!">
                    {row.bulk ? (
                      <Checkbox
                        data-testid="record-select"
                        aria-label={t('record.bulk.selectRow')}
                        checked={selected.has(row.id)}
                        onCheckedChange={(on) => toggle(row.id, on === true)}
                        onClick={(event) => event.stopPropagation()}
                        onKeyDown={(event) => event.stopPropagation()}
                      />
                    ) : null}
                  </TableCell>
                ) : null}
                {row.cells.map((cell, i) => {
                  const title = titleFirst && i === 0
                  return (
                    <TableCell
                      key={heads[i]}
                      data-label={title ? undefined : label(heads[i])}
                      className={`whitespace-normal ${title ? titleCell : titleFirst ? valueCell : ''}`}
                    >
                      <div className="min-w-0">
                        {cell}
                        {heads[i] === 'colService' && row.hint ? (
                          <span className="block text-xs text-muted-foreground">{row.hint}</span>
                        ) : null}
                      </div>
                    </TableCell>
                  )
                })}
                <TableCell
                  data-label={label('colStatus')}
                  className={titleFirst ? valueCell : undefined}
                >
                  <div className="min-w-0">
                    <Badge variant={STATUS_VARIANT[row.status] ?? 'neutral'}>
                      {label(`status_${row.status}`)}
                    </Badge>
                    {row.reason ? (
                      <span className="block text-xs text-muted-foreground">{row.reason}</span>
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </>
    )
  }
  const caption = 'text-xs text-muted-foreground'

  const tabMenu = (
    <ActionsMenu
      title={ts('moreActions')}
      items={[
        {
          key: 'print',
          label: label(`print_${tab}`),
          description: label('printHint'),
          icon: <PrinterIcon />,
          onSelect: () =>
            window.open(`/pacientes/${patientId}/imprimir/${tab}`, '_blank', 'noopener'),
        },
      ]}
    />
  )

  return (
    <>
      <nav className="flex overflow-x-auto border-b" aria-label={label('tabs')}>
        {tabs.map((item) => (
          <Link
            key={item}
            href={`/pacientes/${patientId}?aba=${item}`}
            aria-current={tab === item ? 'page' : undefined}
            className={`inline-flex min-h-11 min-w-28 flex-1 items-center justify-center border-b-2 px-3 text-center text-sm whitespace-nowrap focus-visible:-outline-offset-3 ${
              tab === item
                ? 'border-primary font-semibold text-primary-ink'
                : 'border-transparent text-muted-foreground'
            }`}
          >
            {label(`tab_${item}`)}
          </Link>
        ))}
      </nav>

      {tab === 'appointments' ? (
        <RecordTabCard
          title={
            <>
              {total !== null ? (
                <p className="font-heading text-base font-bold text-ink" data-testid="tab-count">
                  {t('record.count_appointments', { count: total })}
                </p>
              ) : null}
              {notice ? <p className={caption}>{notice}</p> : null}
            </>
          }
          actions={tabAction}
          menu={tabMenu}
        >
          {table(
            label('tab_appointments'),
            ['colDate', 'colNumber', 'colProfessional', 'colService', 'colRoom', 'colStatus'],
            rows,
          )}
          {bulk ? (
            <BulkBar
              items={chosen.map((row) => ({ id: row.id, updatedAt: row.bulk!.updatedAt }))}
              canCancel={bulk.canCancel}
              canDelete={bulk.canDelete}
              onDone={() => setSelected(new Set())}
            />
          ) : null}
        </RecordTabCard>
      ) : tab === 'finance' ? (
        <RecordTabCard
          title={
            <>
              {total !== null && total > 0 ? (
                <p className="font-heading text-base font-bold text-ink" data-testid="tab-count">
                  {t('record.count_finance', { count: total })}
                </p>
              ) : null}
              {notice ? <p className={caption}>{notice}</p> : null}
            </>
          }
          menu={tabMenu}
        >
          <FinanceGroups
            rows={financeRows}
            today={today}
            totals={totals}
            counts={counts}
            openRow={opening.finance ? setOpened : null}
          />
        </RecordTabCard>
      ) : (
        <RecordTabCard
          title={
            <>
              {total !== null ? (
                <p className="font-heading text-base font-bold text-ink" data-testid="tab-count">
                  {t('record.count_sales', { count: total })}
                </p>
              ) : null}
              {notice ? <p className={caption}>{notice}</p> : null}
            </>
          }
          actions={tabAction}
          menu={tabMenu}
        >
          {table(
            label('tab_sales'),
            ['colSold', 'colService', 'colSeller', 'colValue', 'colStatus'],
            rows,
          )}
        </RecordTabCard>
      )}

      {opened && tab === 'appointments' ? (
        <AppointmentPanel appointmentId={opened} onClose={closeOpened} />
      ) : null}
      {opened && tab === 'finance' ? (
        <EntryLauncher entryId={opened} mode="open" onClose={closeOpened} />
      ) : null}
      {opened && tab === 'sales' && opening.sales?.rows[opened] ? (
        <SalePanel
          sale={opening.sales.rows[opened]}
          timezone={opening.sales.timezone}
          showMoney={opening.sales.showMoney}
          format={opening.sales.format}
          canEdit={opening.sales.canEdit}
          canCancel={opening.sales.canCancel}
          scheduleOptions={opening.sales.scheduleOptions}
          onClose={closeOpened}
          onSaved={() => router.refresh()}
          onCancelled={closeOpened}
        />
      ) : null}
    </>
  )
}
