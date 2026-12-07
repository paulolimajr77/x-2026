'use client'
// Planos e pacotes acabando: paciente, serviço, tipo, saldo e a data de fim. Mesmas regras de
// nome restrito da lista de vendas; esta tela não mostra dinheiro.
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { fullDay, type Money } from '@/components/finance/shared'

export type EndingRow = {
  saleId: string
  patientId: string | null
  patientName: string | null
  serviceName: string
  kind: 'package' | 'plan'
  quantity: number
  remaining: number
  periodEnd: string | null
  validUntil: string | null
}

export function EndingTable({ rows, format }: { rows: EndingRow[]; format: Money }) {
  const t = useTranslations('sales.list')
  const ts = useTranslations('sales')

  return (
    <Table className="table-cards" aria-label={t('ending.tableLabel')}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('table.patient')}</TableHead>
          <TableHead>{t('table.service')}</TableHead>
          <TableHead>{t('table.kind')}</TableHead>
          <TableHead>{t('table.remaining')}</TableHead>
          <TableHead>{t('ending.ends')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const end = row.kind === 'plan' ? row.periodEnd : row.validUntil
          return (
            <TableRow key={row.saleId} data-testid="ending-row">
              <TableCell data-label={t('table.patient')} className="whitespace-normal">
                {row.patientId && row.patientName ? (
                  <Link
                    href={`/pacientes/${row.patientId}`}
                    className="font-bold break-words text-ink hover:underline"
                  >
                    {row.patientName}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">{t('restrictedPatient')}</span>
                )}
              </TableCell>
              <TableCell data-label={t('table.service')} className="whitespace-normal">
                <span className="font-semibold break-words text-ink">{row.serviceName}</span>
              </TableCell>
              <TableCell data-label={t('table.kind')}>{ts(`panel.kinds.${row.kind}`)}</TableCell>
              <TableCell data-label={t('table.remaining')}>
                {t('remaining', { remaining: row.remaining, total: row.quantity })}
              </TableCell>
              <TableCell data-label={t('ending.ends')}>
                {end
                  ? t('ending.endsOn', { date: fullDay(end, format.locale) })
                  : t('ending.noDate')}
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
