'use client'
// Tabela da lista de vendas com as abas "Pacotes N | Planos N". As colunas de dinheiro só
// aparecem com sales.finance_view; no celular as linhas viram cartões (table-cards).
import { ChevronRightIcon } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { fullDay, money, type Money } from '@/components/finance/shared'
import { salesHref, splitByKind, type SalesKind, type SalesParams } from '@/lib/sales/list-view'

export type SalesRow = {
  saleId: string
  patientId: string | null
  patientName: string | null
  serviceName: string
  kind: 'package' | 'plan'
  quantity: number
  remaining: number
  unscheduled: number
  totalCents: number | null
  openCents: number | null
  status: 'cancelled' | 'paid' | 'open' | 'no_charge'
  soldOn: string
  ownerName: string | null
  /** Quem registrou a venda (1.46); ausente na ficha do paciente. */
  registeredByName?: string | null
}

const STATUS_VARIANT = {
  open: 'warn',
  paid: 'ok',
  cancelled: 'neutral',
  no_charge: 'neutral',
} as const

export function SalesTable({
  rows,
  state,
  showMoney,
  format,
  onOpen,
}: {
  rows: SalesRow[]
  state: SalesParams
  showMoney: boolean
  format: Money
  onOpen: (sale: SalesRow) => void
}) {
  const t = useTranslations('sales.list')
  const ts = useTranslations('sales')
  const { packages, plans } = splitByKind(rows)
  const tabs: {
    key: Exclude<SalesKind, 'all'>
    count: number
    label: 'tabs.packages' | 'tabs.plans'
  }[] = [
    { key: 'package', count: packages.length, label: 'tabs.packages' },
    { key: 'plan', count: plans.length, label: 'tabs.plans' },
  ]

  return (
    <div>
      <div
        className="flex flex-wrap gap-2 border-b px-[18px] py-3 max-tab:px-3.5"
        role="group"
        aria-label={t('tabs.label')}
      >
        {tabs.map((tab) => (
          <Link
            key={tab.key}
            href={salesHref({ ...state, kind: state.kind === tab.key ? 'all' : tab.key })}
            aria-current={state.kind === tab.key ? 'page' : undefined}
            className={
              state.kind === tab.key
                ? 'inline-flex min-h-11 items-center rounded-full border border-transparent bg-primary-soft px-3 text-sm font-bold text-primary-ink'
                : 'inline-flex min-h-11 items-center rounded-full border bg-card px-3 text-sm font-semibold text-foreground hover:bg-muted'
            }
          >
            {t(tab.label, { count: tab.count })}
          </Link>
        ))}
      </div>

      <Table className="table-cards" aria-label={t('table.label')}>
        <TableHeader>
          <TableRow>
            <TableHead>{t('table.patient')}</TableHead>
            <TableHead>{t('table.service')}</TableHead>
            <TableHead>{t('table.kind')}</TableHead>
            <TableHead>{t('table.remaining')}</TableHead>
            {showMoney ? <TableHead>{t('table.total')}</TableHead> : null}
            <TableHead>{t('table.soldOn')}</TableHead>
            <TableHead>{t('table.registeredBy')}</TableHead>
            {showMoney ? <TableHead>{t('table.open')}</TableHead> : null}
            <TableHead>{t('table.status')}</TableHead>
            <TableHead>
              <span className="sr-only">{t('table.actions')}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((sale) => (
            <TableRow
              key={sale.saleId}
              data-testid="sale-row"
              tabIndex={0}
              className="cursor-pointer"
              // A linha inteira abre o painel; links e botões internos seguem com a ação deles.
              onClick={(event) => {
                if ((event.target as HTMLElement).closest('a, button')) return
                onOpen(sale)
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                if ((event.target as HTMLElement).closest('a, button')) return
                event.preventDefault()
                onOpen(sale)
              }}
            >
              <TableCell data-label={t('table.patient')} className="whitespace-normal">
                {sale.patientId && sale.patientName ? (
                  <Link
                    href={`/pacientes/${sale.patientId}`}
                    className="font-bold break-words text-ink hover:underline"
                  >
                    {sale.patientName}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">{t('restrictedPatient')}</span>
                )}
              </TableCell>
              <TableCell data-label={t('table.service')} className="whitespace-normal">
                <span className="font-semibold break-words text-ink">{sale.serviceName}</span>
              </TableCell>
              <TableCell data-label={t('table.kind')}>{ts(`panel.kinds.${sale.kind}`)}</TableCell>
              <TableCell data-label={t('table.remaining')}>
                {t('remaining', { remaining: sale.remaining, total: sale.quantity })}
              </TableCell>
              {showMoney ? (
                <TableCell data-label={t('table.total')}>
                  {sale.totalCents === null ? t('cards.hidden') : money(sale.totalCents, format)}
                </TableCell>
              ) : null}
              <TableCell data-label={t('table.soldOn')}>
                {fullDay(sale.soldOn, format.locale)}
              </TableCell>
              <TableCell data-label={t('table.registeredBy')} data-testid="sale-registered-by-cell">
                {sale.registeredByName ?? '—'}
              </TableCell>
              {showMoney ? (
                <TableCell data-label={t('table.open')}>
                  {sale.openCents === null ? t('cards.hidden') : money(sale.openCents, format)}
                </TableCell>
              ) : null}
              <TableCell data-label={t('table.status')}>
                <Badge variant={STATUS_VARIANT[sale.status]}>{t(`status.${sale.status}`)}</Badge>
              </TableCell>
              <TableCell className="text-right">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="min-h-11 min-w-11"
                  aria-label={t('table.openSale', { service: sale.serviceName })}
                  onClick={() => onOpen(sale)}
                >
                  <ChevronRightIcon aria-hidden="true" />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
