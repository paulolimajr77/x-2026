'use client'
import { AppointmentPanel } from '@/components/agenda/appointment-panel'
import { EntryLauncher } from '@/components/finance/entry-launcher'
import type { Money } from '@/components/finance/shared'
import { MoreMenu } from '@/components/layout/MoreMenu'
import { SalePanel } from '@/components/sales/sale-panel'
import type { SalesRow } from '@/components/sales/sales-table'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'

import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { Eye, EyeOff } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useRef, useState, useTransition } from 'react'
import { MemberAvatar } from '@/components/settings/team/MemberAvatar'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import { Alert } from '@/components/ui/alert'
import { ReferralsDialog } from '@/components/patients/referrals-dialog'
import { RequestDataPanel } from '@/components/patients/request-data-panel'
import { Button } from '@/components/ui/button'
import {
  archivePatient,
  archivePatientCancelling,
  revealPatientTaxId,
  setPatientStatus,
} from '@/lib/patients/actions'
import type { SaleBalance } from '@/lib/patients/packages'
import type { PatientRecordTab } from '@/lib/patients/record'

type Props = {
  orgId: string
  patient: {
    id: string
    name: string
    preferredName: string | null
    phone: string | null
    phoneLabel: string | null
    since: string
    email: string | null
    status: 'active' | 'inactive'
    birthDate: string | null
    age: number | null
    maskedTaxId: string | null
    updatedAt: string
  }
  // undefined = sem permissão (o quadro não aparece); null = nada a mostrar.
  cards: {
    next?: { when: string; detail: string | null } | null
    lastVisit?: { ago: string; date: string } | null
    packages?: {
      remaining: number
      quantity: number
      scheduled: number
      unscheduled: number
      items: (SaleBalance & { unscheduled: number })[]
    }
    finance?: { open: string; overdue: string; overdueCount: number }
  }
  total: number | null
  totals: { overdueTitle?: string; upcomingTitle?: string; settledTitle?: string }
  counts: { overdueTitle?: number; upcomingTitle?: number; settledTitle?: number }
  tabs: PatientRecordTab[]
  tab: PatientRecordTab | null
  rows: { id: string; cells: string[]; status: string; hint?: string; reason?: string }[]
  order: 'asc' | 'desc'
  openAppointments: number
  tabAction: React.ReactNode
  notice: string | null
  details: { label: string; value: string; href?: string }[]
  actions: React.ReactNode
  /** O que cada aba abre ao tocar na linha (1.29); sem permissão, a linha não abre. */
  opening: {
    appointments: boolean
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
  canEdit: boolean
  canArchive: boolean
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
  no_show: 'warn',
  overdue: 'danger',
}

export function PatientRecordView({
  orgId,
  patient,
  cards,
  total,
  totals,
  counts,
  tabs,
  tab,
  rows,
  order,
  openAppointments,
  tabAction,
  notice,
  details,
  actions,
  opening,
  canEdit,
  canArchive,
}: Props) {
  const t = useTranslations('patients')
  const router = useRouter()
  const [revealed, setRevealed] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<'archive' | 'inactivate' | null>(null)
  const [activating, setActivating] = useState(false)
  const [extra, setExtra] = useState<'request' | 'referrals' | null>(null)
  const tc = useTranslations('confirmations')
  const [pending, startTransition] = useTransition()
  // Com atendimento em aberto a exclusão pede uma segunda confirmação.
  const [second, setSecond] = useState(false)
  // Linha aberta: o painel do atendimento, do lançamento ou da venda, por cima da ficha.
  const [opened, setOpened] = useState<string | null>(null)
  // A janela abre pelo menu "…", que já fechou: ao sair dela o foco volta ao botão.
  const moreButton = useRef<HTMLButtonElement>(null)

  const errorText = (code: string | null | undefined) =>
    code && t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic')
  const label = (key: string) =>
    t.has(`record.${key}` as never) ? t(`record.${key}` as never) : key

  function reveal() {
    setError(null)
    startTransition(async () => {
      const res = await revealPatientTaxId(orgId, patient.id)
      if (res.ok) setRevealed(res.taxId)
      else setError(errorText(res.error))
    })
  }

  function toggleStatus() {
    setError(null)
    startTransition(async () => {
      const next = patient.status === 'active' ? 'inactive' : 'active'
      const res = await setPatientStatus(orgId, patient.id, next, patient.updatedAt)
      setConfirming(null)
      if (res.error) setError(errorText(res.error))
      else router.refresh()
    })
  }

  function archive() {
    setError(null)
    startTransition(async () => {
      const res = await archivePatient(orgId, patient.id, patient.updatedAt)
      if (res.error) {
        setError(errorText(res.error))
        setConfirming(null)
        router.refresh()
      } else router.push('/pacientes')
    })
  }

  const card = 'flex flex-col items-start gap-1 rounded-md border bg-card p-3'
  const value = 'text-lg font-bold text-ink'
  const withOpen = confirming === 'archive' && openAppointments > 0

  function close() {
    setConfirming(null)
    setSecond(false)
  }

  function cancelAndArchive() {
    setError(null)
    startTransition(async () => {
      const res = await archivePatientCancelling(
        orgId,
        patient.id,
        patient.updatedAt,
        openAppointments,
        label('cancelReason'),
      )
      if (res.error) {
        setError(errorText(res.error))
        close()
        router.refresh()
      } else router.push('/pacientes')
    })
  }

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

  function table(name: string, heads: string[], list: Props['rows']) {
    if (list.length === 0) return <p className="text-sm">{label('empty')}</p>
    return (
      <Table className="table-cards" aria-label={name}>
        <TableHeader>
          <TableRow>
            {heads.map((head) => (
              <TableHead
                key={head}
                aria-sort={
                  head === 'colDate' ? (order === 'asc' ? 'ascending' : 'descending') : undefined
                }
              >
                {head === 'colDate' ? (
                  <Link
                    href={`/pacientes/${patient.id}?aba=appointments&ordem=${order === 'asc' ? 'desc' : 'asc'}`}
                    className="underline"
                  >
                    {label(head)} <span aria-hidden="true">{order === 'asc' ? '↑' : '↓'}</span>
                  </Link>
                ) : (
                  label(head)
                )}
              </TableHead>
            ))}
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
                    className: 'cursor-pointer hover:bg-muted focus-visible:outline-2',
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
              {row.cells.map((cell, i) => (
                <TableCell
                  key={heads[i]}
                  data-label={label(heads[i])}
                  className="whitespace-normal"
                >
                  {cell}
                  {heads[i] === 'colService' && row.hint ? (
                    <span className="block text-xs text-muted-foreground">{row.hint}</span>
                  ) : null}
                </TableCell>
              ))}
              <TableCell data-label={label('colStatus')}>
                <Badge variant={STATUS_VARIANT[row.status] ?? 'neutral'}>
                  {label(`status_${row.status}`)}
                </Badge>
                {row.reason ? (
                  <span className="block text-xs text-muted-foreground">{row.reason}</span>
                ) : null}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    )
  }
  const caption = 'text-xs text-muted-foreground'

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <MemberAvatar name={patient.name} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={patient.status === 'active' ? 'ok' : 'neutral'}>
                {label(patient.status)}
              </Badge>
              <span className={caption} data-testid="record-since">
                {t('record.since', { month: patient.since })}
              </span>
            </div>
            <h1 className="text-2xl font-bold break-words text-ink">{patient.name}</h1>
            {patient.preferredName ? <p className={caption}>{patient.preferredName}</p> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 max-tab:grid max-tab:w-full max-tab:grid-cols-2">
          {actions}
          {canEdit ? (
            <Button type="button" variant="outline" onClick={() => setExtra('request')}>
              {t('intake.requestData')}
            </Button>
          ) : null}
          {patient.phone ? (
            <Button asChild variant="outline">
              <a
                href={`https://wa.me/${patient.phone.replace(/\D/g, '')}`}
                target="_blank"
                rel="noreferrer"
              >
                WhatsApp
              </a>
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={moreButton}
                variant="outline"
                aria-label={label('more')}
                disabled={pending}
              >
                …
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {canEdit ? (
                <DropdownMenuItem asChild>
                  <Link href={`/pacientes/${patient.id}?editar=1`}>{label('edit')}</Link>
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={() => setExtra('referrals')}>
                {t('intake.referrals')}
              </DropdownMenuItem>
              {canEdit ? (
                <DropdownMenuItem
                  onSelect={() =>
                    patient.status === 'active' ? setConfirming('inactivate') : setActivating(true)
                  }
                >
                  {patient.status === 'active' ? label('inactivate') : label('activate')}
                </DropdownMenuItem>
              ) : null}
              {canArchive ? (
                <DropdownMenuItem onSelect={() => setConfirming('archive')}>
                  {label('archive')}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {extra === 'request' ? (
        <RequestDataPanel
          patientId={patient.id}
          patientName={patient.name}
          onClose={() => setExtra(null)}
        />
      ) : null}
      {extra === 'referrals' ? (
        <ReferralsDialog
          patientId={patient.id}
          patientName={patient.name}
          onClose={() => setExtra(null)}
        />
      ) : null}

      {error ? <Alert variant="danger">{error}</Alert> : null}

      {activating ? (
        <ConfirmDialog
          testId="patient-activate-confirm"
          returnFocusLabel={label('more')}
          title={tc('patientActivate.title')}
          description={tc('patientActivate.text', { name: patient.name })}
          confirmLabel={tc('patientActivate.yes')}
          pending={pending}
          onClose={() => setActivating(false)}
          onConfirm={() => {
            setActivating(false)
            toggleStatus()
          }}
        />
      ) : null}

      <Dialog open={confirming !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            moreButton.current?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {label(confirming === 'inactivate' ? 'inactivate' : 'archive')}: {patient.name}
            </DialogTitle>
            <DialogDescription>
              {withOpen
                ? t(second ? 'record.openSecond' : 'record.openWarning', {
                    count: openAppointments,
                  })
                : label(confirming === 'inactivate' ? 'inactivateConfirm' : 'archiveConfirm')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={pending}>
              {label('cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={
                withOpen
                  ? second
                    ? cancelAndArchive
                    : () => setSecond(true)
                  : confirming === 'inactivate'
                    ? toggleStatus
                    : archive
              }
              disabled={pending}
            >
              {label(
                withOpen
                  ? second
                    ? 'cancelAndArchiveYes'
                    : 'cancelAndArchive'
                  : confirming === 'inactivate'
                    ? 'inactivateYes'
                    : 'archiveYes',
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div>
          <dt className={caption}>{label('phone')}</dt>
          <dd>{patient.phoneLabel ?? '—'}</dd>
        </div>
        <div className="min-w-0">
          <dt className={caption}>{label('email')}</dt>
          <dd className="break-all">{patient.email ?? '—'}</dd>
        </div>
        <div>
          <dt className={caption}>{label('birthDate')}</dt>
          <dd>
            {patient.birthDate ?? '—'}
            {patient.age !== null ? ` (${t('record.age', { age: patient.age })})` : ''}
          </dd>
        </div>
        <div>
          <dt className={caption}>{label('taxId')}</dt>
          <dd className="flex items-center gap-1">
            <span data-testid="tax-id">{revealed ?? patient.maskedTaxId ?? '—'}</span>
            {patient.maskedTaxId ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={label(revealed ? 'hide' : 'reveal')}
                onClick={revealed ? () => setRevealed(null) : reveal}
                disabled={pending}
              >
                {revealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </Button>
            ) : null}
          </dd>
        </div>
        {details.map((d) => (
          <div key={`${d.label}-${d.value}`}>
            <dt className={caption}>{d.label}</dt>
            <dd className="break-words">
              {d.href ? (
                <Link href={d.href} className="underline">
                  {d.value}
                </Link>
              ) : (
                d.value
              )}
            </dd>
          </div>
        ))}
      </dl>

      <section
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
        data-testid="record-cards"
      >
        {cards.next !== undefined ? (
          <div className={card}>
            <p className={caption}>{label('cardNext')}</p>
            <p className={value}>{cards.next?.when ?? label('none')}</p>
            {cards.next?.detail ? <p className={caption}>{cards.next.detail}</p> : null}
          </div>
        ) : null}
        {cards.packages ? <PackagesCard className={card} packages={cards.packages} /> : null}
        {cards.lastVisit !== undefined ? (
          <div className={card}>
            <p className={caption}>{label('cardLastVisit')}</p>
            <p className={value}>{cards.lastVisit?.ago ?? label('none')}</p>
            {cards.lastVisit ? (
              <p className={caption}>{t('record.visitOn', { date: cards.lastVisit.date })}</p>
            ) : null}
          </div>
        ) : null}
        {cards.finance ? (
          <div className={card}>
            <p className={caption}>{label('cardFinance')}</p>
            <p className={value}>{t('record.openValue', { value: cards.finance.open })}</p>
            {cards.finance.overdueCount > 0 ? (
              <>
                <Badge variant="danger">{label('overdueBadge')}</Badge>
                <p className={caption}>
                  {t('record.overdueDetail', {
                    value: cards.finance.overdue,
                    count: cards.finance.overdueCount,
                  })}
                </p>
              </>
            ) : (
              <p className={caption}>{label('nothingOverdue')}</p>
            )}
          </div>
        ) : null}
      </section>

      {tab ? (
        <>
          <nav className="flex gap-2 border-b" aria-label={label('tabs')}>
            {tabs.map((item) => (
              <Link
                key={item}
                href={`/pacientes/${patient.id}?aba=${item}`}
                aria-current={tab === item ? 'page' : undefined}
                className={tab === item ? 'border-b-2 border-primary px-2 py-1' : 'px-2 py-1'}
              >
                {label(`tab_${item}`)}
              </Link>
            ))}
          </nav>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              {total !== null ? (
                <p className="text-sm font-medium" data-testid="tab-count">
                  {t(`record.count_${tab}`, { count: total })}
                </p>
              ) : null}
              {notice ? <p className={caption}>{notice}</p> : null}
            </div>
            <div className="ml-auto flex gap-2">
              {tabAction}
              <MoreMenu
                items={[
                  {
                    key: 'print',
                    label: label(`print_${tab}`),
                    description: label('printHint'),
                    onSelect: () =>
                      window.open(`/pacientes/${patient.id}/imprimir/${tab}`, '_blank', 'noopener'),
                  },
                ]}
              />
            </div>
          </div>
          {tab === 'finance'
            ? (
                [
                  ['overdueTitle', rows.filter((r) => r.status === 'overdue')],
                  ['upcomingTitle', rows.filter((r) => r.status === 'pending')],
                  ['settledTitle', rows.filter((r) => !['overdue', 'pending'].includes(r.status))],
                ] as const
              ).map(([title, list]) =>
                title === 'settledTitle' ? (
                  // As recebidas ficam recolhidas, com a contagem e o total no título (1.29).
                  <details
                    key={title}
                    className="flex flex-col gap-2"
                    data-testid={`group-${title}`}
                  >
                    <summary className="flex cursor-pointer items-center justify-between gap-2 max-desk:min-h-11">
                      <h2 className="inline text-sm font-bold text-ink">
                        {label(title)} · {counts[title] ?? list.length}
                      </h2>
                      {totals[title] ? (
                        <span className="text-sm font-bold text-ink" data-testid="group-total">
                          {totals[title]}
                        </span>
                      ) : null}
                    </summary>
                    {table(
                      label(title),
                      ['colDue', 'colValue', 'colDescription', 'colStatus'],
                      list,
                    )}
                  </details>
                ) : (
                  <section
                    key={title}
                    className="flex flex-col gap-2"
                    data-testid={`group-${title}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-bold text-ink">
                        {label(title)} · {counts[title] ?? list.length}
                      </h2>
                      {totals[title] ? (
                        <span className="text-sm font-bold text-ink" data-testid="group-total">
                          {totals[title]}
                        </span>
                      ) : null}
                    </div>
                    {table(
                      label(title),
                      ['colDue', 'colValue', 'colDescription', 'colStatus'],
                      list,
                    )}
                  </section>
                ),
              )
            : tab === 'sales'
              ? table(
                  label('tab_sales'),
                  ['colSold', 'colService', 'colOwner', 'colValue', 'colStatus'],
                  rows,
                )
              : table(
                  label('tab_appointments'),
                  ['colNumber', 'colDate', 'colProfessional', 'colService', 'colRoom', 'colStatus'],
                  rows,
                )}
        </>
      ) : null}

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
    </div>
  )
}

function PackagesCard({
  className,
  packages,
}: {
  className: string
  packages: NonNullable<Props['cards']['packages']>
}) {
  const t = useTranslations('patients.record')
  const caption = 'text-xs text-muted-foreground'
  const [first] = packages.items
  return (
    <div className={className}>
      <p className={caption}>{t('cardRemaining')}</p>
      {first ? (
        <>
          <p className="text-sm text-muted-foreground">
            <span className="text-lg font-bold text-ink">{packages.remaining}</span>{' '}
            {t('remainingOf', { total: packages.quantity })}
          </p>
          {packages.items.length === 1 ? (
            <p className="text-sm font-medium">
              {first.service}
              {first.validUntil ? ` · ${t('validUntil', { date: first.validUntil })}` : ''}
            </p>
          ) : null}
          <Progress
            aria-label={t('cardRemaining')}
            value={packages.quantity - packages.remaining}
            max={packages.quantity}
          />
          <p className={caption}>
            {t('split', { scheduled: packages.scheduled, open: packages.unscheduled })}
          </p>
          {packages.items.length > 1 ? (
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="link" className="h-auto p-0">
                  {t('packagesSee', { count: packages.items.length })}
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className="max-h-96 overflow-y-auto"
                data-testid="packages-popover"
              >
                <p className="font-bold">{t('packagesTitle')}</p>
                <p className={caption}>
                  {t('packagesSummary', {
                    remaining: packages.remaining,
                    total: packages.quantity,
                    count: packages.items.length,
                  })}
                </p>
                {packages.items.map((item) => (
                  <div key={item.id} className="flex flex-col gap-1 border-t pt-2">
                    <p className="font-medium">{item.service}</p>
                    <p className={caption}>
                      {t('balance', { remaining: item.remaining, quantity: item.quantity })}
                      {item.validUntil ? ` · ${t('validUntil', { date: item.validUntil })}` : ''}
                    </p>
                    <Progress
                      aria-label={item.service}
                      value={item.quantity - item.remaining}
                      max={item.quantity}
                    />
                    <p className={caption}>{t('doneCount', { count: item.done })}</p>
                    <p className={caption}>
                      {t('split', { scheduled: item.scheduled, open: item.unscheduled })}
                    </p>
                  </div>
                ))}
              </PopoverContent>
            </Popover>
          ) : null}
        </>
      ) : (
        <p className="text-lg font-bold text-ink">{t('noPackages')}</p>
      )}
    </div>
  )
}
