'use client'
// Tabela da lista completa. Mostra pacote ou plano (só para quem tem patients.packages_view),
// a última visita relativa e o atalho do WhatsApp; o menu da linha é o mesmo de antes.
import { MessageCircle } from 'lucide-react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { RowMenu } from '@/components/layout/RowMenu'
import { MemberAvatar } from '@/components/settings/team/MemberAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Progress } from '@/components/ui/progress'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { sessionsPercent } from '@/lib/patients/list'

export type PatientListRow = {
  id: string
  name: string
  phone: string | null
  phoneE164: string | null
  whatsappHref: string | null
  email: string | null
  status: 'active' | 'inactive'
  responsibleName: string | null
  /** Dias civis desde a última visita; null = sem visita. */
  lastVisitDays: number | null
  hasAppointments: boolean
  sessionsRemaining: number | null
  sessionsTotal: number | null
  planName: string | null
  planSoldOn: string | null
  planOthers: number | null
}

const shortDate = (day: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  )

export function PatientListTable({
  patients,
  canSeePackages,
  canSchedule,
  canSell,
  menu,
  onMenuChange,
  onSchedule,
  onSell,
  canRequestData,
  onRequestData,
  onReferrals,
}: {
  patients: PatientListRow[]
  canSeePackages: boolean
  canSchedule: boolean
  canSell: boolean
  menu: string | null
  onMenuChange: (open: boolean, id: string) => void
  onSchedule: (patient: PatientListRow) => void
  onSell: (patient: PatientListRow) => void
  canRequestData: boolean
  onRequestData: (patient: PatientListRow) => void
  onReferrals: (patient: PatientListRow) => void
}) {
  const t = useTranslations('patients')
  const locale = useLocale()
  const lastVisit = (days: number | null) =>
    days === null
      ? t('table.noVisits')
      : days === 0
        ? t('table.today')
        : days === 1
          ? t('table.yesterday')
          : t('table.daysAgo', { days })

  return (
    <Table className="table-cards" aria-label={t('table.label')}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('table.patient')}</TableHead>
          <TableHead>{t('table.phone')}</TableHead>
          <TableHead>{t('table.status')}</TableHead>
          {canSeePackages ? <TableHead>{t('table.plan')}</TableHead> : null}
          <TableHead>{t('table.lastVisit')}</TableHead>
          <TableHead>
            <span className="sr-only">{t('table.actions')}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {patients.map((p) => {
          const percent = sessionsPercent(p.sessionsRemaining, p.sessionsTotal)
          const sessionsLabel =
            p.sessionsRemaining !== null && p.sessionsTotal !== null
              ? t('table.sessionsLeft', { remaining: p.sessionsRemaining, total: p.sessionsTotal })
              : null
          return (
            <TableRow key={p.id} data-testid="patient-row">
              <TableCell data-label={t('table.patient')} className="whitespace-normal">
                <div className="flex min-w-0 items-center gap-2.5">
                  <MemberAvatar name={p.name} className="max-tab:hidden" />
                  <div className="min-w-0">
                    <Link
                      href={`/pacientes/${p.id}`}
                      className="font-bold break-words text-ink hover:underline"
                    >
                      {p.name}
                    </Link>
                    {p.email ? (
                      <p className="text-xs break-all text-muted-foreground">{p.email}</p>
                    ) : null}
                    {p.responsibleName ? (
                      <p
                        className="text-xs break-words text-muted-foreground"
                        data-testid="patient-responsible"
                      >
                        {t('dependentOf', { name: p.responsibleName })}
                      </p>
                    ) : null}
                  </div>
                </div>
              </TableCell>
              <TableCell data-label={t('table.phone')}>
                <div className="flex items-center gap-1.5">
                  <span>{p.phone ?? t('noPhone')}</span>
                  {p.whatsappHref ? (
                    <Button asChild variant="ghost" size="icon" className="shrink-0">
                      <Link
                        href={p.whatsappHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={t('table.whatsapp', { name: p.name })}
                        data-testid="patient-whatsapp"
                      >
                        <MessageCircle aria-hidden="true" />
                      </Link>
                    </Button>
                  ) : null}
                </div>
              </TableCell>
              <TableCell data-label={t('table.status')}>
                <Badge variant={p.status === 'active' ? 'ok' : 'neutral'}>
                  {t(`status.${p.status}`)}
                </Badge>
              </TableCell>
              {canSeePackages ? (
                <TableCell data-label={t('table.plan')} className="whitespace-normal">
                  {p.planName ? (
                    <div className="flex min-w-[150px] flex-col gap-1">
                      <p className="font-semibold break-words text-ink">
                        {p.planName}
                        {p.planOthers !== null && p.planOthers > 0 ? (
                          <span className="ml-1 text-xs font-normal text-muted-foreground">
                            <span aria-hidden="true">
                              {t('table.planOthers', { count: p.planOthers })}
                            </span>
                            <span className="sr-only">
                              {t('table.planOthersLabel', { count: p.planOthers })}
                            </span>
                          </span>
                        ) : null}
                      </p>
                      {p.planSoldOn ? (
                        <p className="text-xs text-muted-foreground">
                          {shortDate(p.planSoldOn, locale)}
                        </p>
                      ) : null}
                      {percent !== null && sessionsLabel ? (
                        <div className="flex flex-col gap-1">
                          <span className="text-xs text-muted-foreground">{sessionsLabel}</span>
                          <Progress value={percent} max={100} aria-label={sessionsLabel} />
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <span className="text-muted-foreground">{t('table.noPlan')}</span>
                  )}
                </TableCell>
              ) : null}
              <TableCell data-label={t('table.lastVisit')}>
                <span className="text-muted-foreground">{lastVisit(p.lastVisitDays)}</span>
              </TableCell>
              <TableCell className="text-right">
                <RowMenu
                  label={t('rowMenu', { name: p.name })}
                  testId="patient-menu"
                  open={menu === p.id}
                  onOpenChange={(open) => onMenuChange(open, p.id)}
                >
                  {canSchedule ? (
                    <DropdownMenuItem onSelect={() => onSchedule(p)}>
                      {t('schedule')}
                    </DropdownMenuItem>
                  ) : null}
                  {canSell ? (
                    <DropdownMenuItem onSelect={() => onSell(p)}>{t('newSale')}</DropdownMenuItem>
                  ) : null}
                  {canRequestData ? (
                    <DropdownMenuItem onSelect={() => onRequestData(p)}>
                      {t('intake.requestData')}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem onSelect={() => onReferrals(p)}>
                    {t('intake.referrals')}
                  </DropdownMenuItem>
                </RowMenu>
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
