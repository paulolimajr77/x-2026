'use client'
import { AppointmentPanel } from '@/components/agenda/appointment-panel'
import { EntryLauncher } from '@/components/finance/entry-launcher'
import type { Money } from '@/components/finance/shared'
import { SalePanel } from '@/components/sales/sale-panel'
import type { SalesRow } from '@/components/sales/sales-table'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'

import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import {
  CalendarIcon,
  Eye,
  EyeOff,
  FileTextIcon,
  MessageCircleIcon,
  PencilIcon,
  PrinterIcon,
  ShoppingBagIcon,
  Trash2Icon,
  UserCheckIcon,
  UsersIcon,
  UserXIcon,
} from 'lucide-react'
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
import { ActionsMenu, type ActionItem } from '@/components/patients/record/record-actions'
import { RecordPanels, type RecordPanel } from '@/components/patients/record/quick-actions'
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
import type { SaleOptions } from '@/lib/sales/read'

type Props = {
  orgId: string
  patient: {
    id: string
    name: string
    preferredName: string | null
    phone: string | null
    phoneLabel: string | null
    since: string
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
    finance?: { open: string; overdueCount: number }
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
  facts: {
    origin: string | null
    responsible: { id: string; name: string } | null
    dependents: { id: string; name: string }[]
    insurance: { label: string; value: string } | null
  }
  scheduleOptions: ScheduleOptions | null
  saleOptions: SaleOptions | null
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
  no_show: 'danger',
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
  facts,
  scheduleOptions,
  saleOptions,
  opening,
  canEdit,
  canArchive,
}: Props) {
  const t = useTranslations('patients')
  const ts = useTranslations('shell')
  const router = useRouter()
  const [panel, setPanel] = useState<RecordPanel>(null)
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

  const card =
    'flex min-w-0 flex-col items-start gap-1.5 rounded-xl border bg-card p-5 break-words max-tab:p-3.5'
  const cardTitle = 'text-sm text-muted-foreground'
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

  // No celular, os cartões dos atendimentos têm a data como título e os valores à direita. As
  // regras de .table-cards ficam fora das camadas do Tailwind: por isso o "!".
  const titleCell = 'font-bold text-ink max-tab:block! max-tab:before:hidden!'
  const valueCell =
    'max-tab:grid-cols-[auto_minmax(0,1fr)]! max-tab:text-right! max-tab:before:font-normal! max-tab:*:justify-self-end!'

  function table(name: string, heads: string[], list: Props['rows']) {
    const appointments = heads[0] === 'colDate'
    if (list.length === 0)
      return <p className={appointments ? 'border-t p-4 text-sm' : 'text-sm'}>{label('empty')}</p>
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
              {row.cells.map((cell, i) => {
                const title = appointments && i === 0
                return (
                  <TableCell
                    key={heads[i]}
                    data-label={title ? undefined : label(heads[i])}
                    className={`whitespace-normal ${title ? titleCell : appointments ? valueCell : ''}`}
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
                className={appointments ? valueCell : undefined}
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
    )
  }
  const caption = 'text-xs text-muted-foreground'
  const factValue = 'text-sm font-bold break-words text-ink'
  const factLink =
    'text-sm text-primary-ink underline underline-offset-3 max-tab:inline-flex max-tab:min-h-11 max-tab:items-center'

  const actionItems: ActionItem[] = []
  if (saleOptions)
    actionItems.push({
      key: 'sale',
      label: t('newSale'),
      description: label('saleHint'),
      icon: <ShoppingBagIcon />,
      onSelect: () => setPanel('sale'),
      testId: 'record-action-sale',
    })
  actionItems.push({
    key: 'referrals',
    label: t('intake.referrals'),
    description: label('referralsHint'),
    icon: <UsersIcon />,
    onSelect: () => setExtra('referrals'),
    testId: 'record-action-referrals',
  })
  if (canEdit) {
    const active = patient.status === 'active'
    actionItems.push(
      {
        key: 'edit',
        label: label('edit'),
        description: label('editHint'),
        icon: <PencilIcon />,
        href: `/pacientes/${patient.id}?editar=1`,
        testId: 'record-action-edit',
      },
      {
        key: 'status',
        label: label(active ? 'inactivate' : 'activate'),
        description: label(active ? 'inactivateHint' : 'activateHint'),
        icon: active ? <UserXIcon /> : <UserCheckIcon />,
        onSelect: () => (active ? setConfirming('inactivate') : setActivating(true)),
        testId: 'record-action-status',
      },
    )
  }
  if (canArchive)
    actionItems.push({
      key: 'archive',
      label: label('archive'),
      description: label('archiveHint'),
      icon: <Trash2Icon />,
      onSelect: () => setConfirming('archive'),
      testId: 'record-action-archive',
    })

  const tabMenu = tab ? (
    <ActionsMenu
      title={ts('moreActions')}
      items={[
        {
          key: 'print',
          label: label(`print_${tab}`),
          description: label('printHint'),
          icon: <PrinterIcon />,
          onSelect: () =>
            window.open(`/pacientes/${patient.id}/imprimir/${tab}`, '_blank', 'noopener'),
        },
      ]}
    />
  ) : null

  return (
    <div className="flex flex-col gap-5">
      <Link
        href="/pacientes"
        className="inline-flex w-fit items-center gap-1 text-sm text-primary-ink underline underline-offset-3 max-tab:-my-2 max-tab:min-h-11"
      >
        <span aria-hidden="true">‹</span>
        {t('title')}
      </Link>

      <header className="rounded-xl border bg-card p-5 max-tab:p-3.5" data-testid="record-header">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <MemberAvatar name={patient.name} className="size-[68px] text-xl" />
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
          <div className="flex flex-wrap gap-2.5 tab:ml-auto max-tab:w-full">
            {scheduleOptions ? (
              <Button type="button" onClick={() => setPanel('schedule')}>
                <CalendarIcon aria-hidden="true" />
                {t('schedule')}
              </Button>
            ) : null}
            {patient.phone ? (
              <Button asChild variant="outline">
                <a
                  href={`https://wa.me/${patient.phone.replace(/\D/g, '')}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <MessageCircleIcon aria-hidden="true" />
                  WhatsApp
                </a>
              </Button>
            ) : null}
            {/* Celular: "Pedir dados" e "…" na segunda linha, como no desenho. */}
            {scheduleOptions && patient.phone && canEdit ? (
              <span aria-hidden="true" className="-mb-2.5 hidden basis-full max-tab:block" />
            ) : null}
            {canEdit ? (
              <Button type="button" variant="outline" onClick={() => setExtra('request')}>
                <FileTextIcon aria-hidden="true" />
                {t('intake.requestData')}
              </Button>
            ) : null}
            <ActionsMenu
              items={actionItems}
              title={label('more')}
              label={label('more')}
              sheetTestId="record-actions-sheet"
              buttonRef={moreButton}
              disabled={pending}
            />
          </div>
        </div>

        <dl
          className="mt-5 flex flex-wrap items-start gap-x-8 gap-y-3 max-tab:mt-4 max-tab:gap-x-5"
          data-testid="record-facts"
        >
          <div>
            <dt className={caption}>{label('phone')}</dt>
            <dd className={factValue}>{patient.phoneLabel ?? '—'}</dd>
          </div>
          <div>
            <dt className={caption}>{label('taxId')}</dt>
            <dd className={`flex items-center gap-1 ${factValue}`}>
              {patient.maskedTaxId ? (
                <>
                  <span data-testid="tax-id">{revealed ?? patient.maskedTaxId}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="-my-2 max-desk:-my-3"
                    aria-label={label(revealed ? 'hide' : 'reveal')}
                    onClick={revealed ? () => setRevealed(null) : reveal}
                    disabled={pending}
                  >
                    {revealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  </Button>
                </>
              ) : canEdit ? (
                <Link
                  href={`/pacientes/${patient.id}?editar=1`}
                  className="inline-flex items-center rounded-full border border-dashed px-3 py-0.5 text-sm font-normal text-primary-ink max-tab:min-h-11"
                >
                  + {label('add')}
                </Link>
              ) : (
                <span data-testid="tax-id">—</span>
              )}
            </dd>
          </div>
          <div>
            <dt className={caption}>{label('birthDate')}</dt>
            <dd className={factValue}>
              {patient.birthDate ?? '—'}
              {patient.age !== null ? ` · ${t('record.age', { age: patient.age })}` : ''}
            </dd>
          </div>
          {facts.origin ? (
            <div className="min-w-0">
              <dt className={caption}>{label('origin')}</dt>
              <dd className={factValue}>{facts.origin}</dd>
            </div>
          ) : null}
          {facts.dependents.length > 0 ? (
            <div className="min-w-0">
              <dt className={caption}>{label('responsibleFor')}</dt>
              {facts.dependents.map((d) => (
                <dd key={d.id} className="break-words">
                  <Link href={`/pacientes/${d.id}`} className={factLink}>
                    {t('record.dependentName', { name: d.name })}
                  </Link>
                </dd>
              ))}
            </div>
          ) : null}
          {facts.responsible ? (
            <div className="min-w-0">
              <dt className={caption}>{label('dependentOf')}</dt>
              <dd className="break-words">
                <Link href={`/pacientes/${facts.responsible.id}`} className={factLink}>
                  {facts.responsible.name}
                </Link>
              </dd>
            </div>
          ) : null}
          {facts.insurance ? (
            <div className="min-w-0">
              <dt className={caption}>{facts.insurance.label}</dt>
              <dd className={factValue}>{facts.insurance.value}</dd>
            </div>
          ) : null}
        </dl>
      </header>

      <RecordPanels
        patient={{ id: patient.id, name: patient.name }}
        scheduleOptions={scheduleOptions}
        saleOptions={saleOptions}
        panel={panel}
        onClose={() => setPanel(null)}
      />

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

      <section className="grid grid-cols-2 gap-3 desk:grid-cols-4" data-testid="record-cards">
        {cards.next !== undefined ? (
          <div className={card}>
            <p className={cardTitle}>{label('cardNext')}</p>
            <p className={value}>{cards.next?.when ?? label('none')}</p>
            {cards.next?.detail ? <p className={caption}>{cards.next.detail}</p> : null}
          </div>
        ) : null}
        {cards.packages ? <PackagesCard className={card} packages={cards.packages} /> : null}
        {cards.lastVisit !== undefined ? (
          <div className={card}>
            <p className={cardTitle}>{label('cardLastVisit')}</p>
            <p className={value}>{cards.lastVisit?.ago ?? label('none')}</p>
            {cards.lastVisit ? (
              <p className={caption}>{t('record.visitOn', { date: cards.lastVisit.date })}</p>
            ) : null}
          </div>
        ) : null}
        {cards.finance ? (
          <div className={card}>
            <p className={cardTitle}>{label('cardFinance')}</p>
            <p className={value}>{t('record.openValue', { value: cards.finance.open })}</p>
            {cards.finance.overdueCount > 0 ? (
              <>
                <Badge variant="danger">{label('overdueBadge')}</Badge>
                <p className={caption}>
                  {t('record.parcels', { count: cards.finance.overdueCount })}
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
          <nav className="flex gap-1 overflow-x-auto border-b" aria-label={label('tabs')}>
            {tabs.map((item) => (
              <Link
                key={item}
                href={`/pacientes/${patient.id}?aba=${item}`}
                aria-current={tab === item ? 'page' : undefined}
                className={`inline-flex min-h-11 flex-none items-center border-b-2 px-3 text-sm whitespace-nowrap focus-visible:-outline-offset-3 ${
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
            <section className="overflow-hidden rounded-xl border bg-card">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  {total !== null ? (
                    <p
                      className="font-heading text-base font-bold text-ink"
                      data-testid="tab-count"
                    >
                      {t('record.count_appointments', { count: total })}
                    </p>
                  ) : null}
                  {notice ? <p className={caption}>{notice}</p> : null}
                </div>
                <div className="ml-auto flex gap-2.5 max-tab:ml-0 max-tab:w-full">
                  {tabAction}
                  {tabMenu}
                </div>
              </div>
              {table(
                label('tab_appointments'),
                ['colDate', 'colNumber', 'colProfessional', 'colService', 'colRoom', 'colStatus'],
                rows,
              )}
            </section>
          ) : (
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
                {tabMenu}
              </div>
            </div>
          )}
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
              : null}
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
      <p className="text-sm text-muted-foreground">{t('cardRemaining')}</p>
      {first ? (
        <>
          <p className="text-lg font-bold text-ink">
            {t('remainingShort', { remaining: packages.remaining, total: packages.quantity })}
          </p>
          <Progress
            aria-label={t('cardRemaining')}
            value={packages.remaining}
            max={packages.quantity}
          />
          <p className={caption}>
            {t('split', { scheduled: packages.scheduled, open: packages.unscheduled })}
          </p>
          {packages.items.length === 1 && first.validUntil ? (
            <p className={caption}>{t('validUntil', { date: first.validUntil })}</p>
          ) : null}
          {packages.items.length > 1 ? (
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="link" className="h-auto p-0 max-tab:min-h-11">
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
                      value={item.remaining}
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
