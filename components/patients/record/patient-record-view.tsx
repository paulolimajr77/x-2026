'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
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
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  archivePatient,
  archivePatientCancelling,
  revealPatientTaxId,
  setPatientStatus,
} from '@/lib/patients/actions'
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
    next?: { when: string; service: string | null } | null
    lastVisit?: string | null
    sales?: {
      id: string
      service: string
      remaining: number
      quantity: number
      validUntil: string | null
    }[]
    finance?: { open: string; overdue: string }
  }
  tabs: PatientRecordTab[]
  tab: PatientRecordTab | null
  rows: { id: string; cells: string[]; status: string }[]
  order: 'asc' | 'desc'
  openAppointments: number
  tabAction: React.ReactNode
  notice: string | null
  details: { label: string; value: string; href?: string }[]
  actions: React.ReactNode
  canEdit: boolean
  canArchive: boolean
}

export function PatientRecordView({
  orgId,
  patient,
  cards,
  tabs,
  tab,
  rows,
  order,
  openAppointments,
  tabAction,
  notice,
  details,
  actions,
  canEdit,
  canArchive,
}: Props) {
  const t = useTranslations('patients')
  const router = useRouter()
  const [revealed, setRevealed] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<'archive' | 'inactivate' | null>(null)
  const [pending, startTransition] = useTransition()
  // Com atendimento em aberto a exclusão pede uma segunda confirmação.
  const [second, setSecond] = useState(false)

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
      } else router.push('/pacientes')
    })
  }

  const card = 'rounded-md border p-3'
  const withOpen = confirming === 'archive' && openAppointments > 0

  function close() {
    setConfirming(null)
    setSecond(false)
  }

  function cancelAndArchive() {
    setError(null)
    startTransition(async () => {
      const res = await archivePatientCancelling(orgId, patient.id, patient.updatedAt)
      if (res.error) {
        setError(errorText(res.error))
        close()
      } else router.push('/pacientes')
    })
  }

  function table(name: string, heads: string[], list: Props['rows']) {
    if (list.length === 0) return <p className="text-sm">{label('empty')}</p>
    return (
      <Table className="table-cards" aria-label={name}>
        <TableHeader>
          <TableRow>
            {heads.map((head) => (
              <TableHead key={head}>
                {head === 'colDate' ? (
                  <Link
                    href={`/pacientes/${patient.id}?aba=appointments&ordem=${order === 'asc' ? 'desc' : 'asc'}`}
                    className="underline"
                  >
                    {label(head)}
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
            <TableRow key={row.id}>
              {row.cells.map((cell, i) => (
                <TableCell
                  key={heads[i]}
                  data-label={label(heads[i])}
                  className="whitespace-normal"
                >
                  {cell}
                </TableCell>
              ))}
              <TableCell data-label={label('colStatus')}>
                <Badge variant="neutral">{label(`status_${row.status}`)}</Badge>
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
        <div className="flex flex-wrap gap-2">
          {actions}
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
          {canEdit || canArchive ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" aria-label={label('more')} disabled={pending}>
                  …
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canEdit ? (
                  <DropdownMenuItem asChild>
                    <Link href={`/pacientes/${patient.id}?editar=1`}>{label('edit')}</Link>
                  </DropdownMenuItem>
                ) : null}
                {canEdit ? (
                  <DropdownMenuItem
                    onSelect={() =>
                      patient.status === 'active' ? setConfirming('inactivate') : toggleStatus()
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
          ) : null}
        </div>
      </header>

      {error ? <Alert variant="danger">{error}</Alert> : null}

      <Dialog open={confirming !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent>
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

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className={caption}>{label('phone')}</dt>
          <dd>{patient.phoneLabel ?? '—'}</dd>
        </div>
        <div>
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
          <dd className="flex gap-2">
            <span data-testid="tax-id">{revealed ?? patient.maskedTaxId ?? '—'}</span>
            {patient.maskedTaxId && !revealed ? (
              <button type="button" className="underline" onClick={reveal} disabled={pending}>
                {label('reveal')}
              </button>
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
            <p className="font-medium">{cards.next?.when ?? label('none')}</p>
            {cards.next?.service ? <p className={caption}>{cards.next.service}</p> : null}
          </div>
        ) : null}
        {cards.sales !== undefined ? (
          <div className={card}>
            <p className={caption}>{label('cardRemaining')}</p>
            <p className="font-medium">{cards.sales.reduce((sum, s) => sum + s.remaining, 0)}</p>
            {cards.sales.map((s) => (
              <p key={s.id} className={caption}>
                {t('record.saleBalance', {
                  service: s.service,
                  remaining: s.remaining,
                  quantity: s.quantity,
                })}
                {s.validUntil ? ` · ${t('record.validUntil', { date: s.validUntil })}` : ''}
              </p>
            ))}
          </div>
        ) : null}
        {cards.lastVisit !== undefined ? (
          <div className={card}>
            <p className={caption}>{label('cardLastVisit')}</p>
            <p className="font-medium">{cards.lastVisit ?? label('none')}</p>
          </div>
        ) : null}
        {cards.finance ? (
          <div className={card}>
            <p className={caption}>{label('cardFinance')}</p>
            <p className="font-medium">{t('record.open', { value: cards.finance.open })}</p>
            <p className={caption}>{t('record.overdue', { value: cards.finance.overdue })}</p>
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
            <p className={caption}>{notice}</p>
            <div className="flex gap-2">{tabAction}</div>
          </div>
          {tab === 'finance'
            ? (
                [
                  ['overdueTitle', rows.filter((r) => r.status === 'overdue')],
                  ['upcomingTitle', rows.filter((r) => r.status === 'pending')],
                  ['settledTitle', rows.filter((r) => !['overdue', 'pending'].includes(r.status))],
                ] as const
              ).map(([title, list]) => (
                <section key={title} className="flex flex-col gap-2">
                  <h2 className="text-sm font-bold text-ink">{label(title)}</h2>
                  {table(label(title), ['colDue', 'colValue', 'colDescription', 'colStatus'], list)}
                </section>
              ))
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
    </div>
  )
}
