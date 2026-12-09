'use client'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'

import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import {
  CalendarIcon,
  FileTextIcon,
  MessageCircleIcon,
  PencilIcon,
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
import { Alert } from '@/components/ui/alert'
import { ActionsMenu, type ActionItem } from '@/components/patients/record/record-actions'
import { RecordPanels, type RecordPanel } from '@/components/patients/record/quick-actions'
import { RecordCards, type RecordCardsData } from '@/components/patients/record/record-cards'
import {
  RecordFacts,
  recordLabel,
  type RecordFactsData,
} from '@/components/patients/record/record-facts'
import {
  RecordTabs,
  type RecordOpening,
  type RecordRow,
} from '@/components/patients/record/record-tabs'
import type { FinanceEntryRow, FinanceGroupKey } from '@/lib/patients/finance-groups'
import { IntakeSummaryButton } from '@/components/patients/intake-history'
import { ReferralsDialog } from '@/components/patients/referrals-dialog'
import { RequestDataPanel } from '@/components/patients/request-data-panel'
import { Button } from '@/components/ui/button'
import {
  archivePatient,
  archivePatientCancelling,
  revealPatientTaxId,
  setPatientStatus,
} from '@/lib/patients/actions'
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
  cards: RecordCardsData
  total: number | null
  totals: Partial<Record<FinanceGroupKey, string>>
  counts: Partial<Record<FinanceGroupKey, number>>
  tabs: PatientRecordTab[]
  tab: PatientRecordTab | null
  rows: RecordRow[]
  /** As linhas do Financeiro, com a descrição, o recebimento e o valor (1.37b). */
  financeRows: FinanceEntryRow[]
  /** Dia civil da clínica, para contar o atraso de cada lançamento. */
  today: string
  order: 'asc' | 'desc'
  openAppointments: number
  tabAction: React.ReactNode
  notice: string | null
  facts: RecordFactsData
  scheduleOptions: ScheduleOptions | null
  saleOptions: SaleOptions | null
  opening: RecordOpening
  canEdit: boolean
  canArchive: boolean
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
  financeRows,
  today,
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
  // A janela abre pelo menu "…", que já fechou: ao sair dela o foco volta ao botão.
  const moreButton = useRef<HTMLButtonElement>(null)

  const errorText = (code: string | null | undefined) =>
    code && t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic')
  const label = (key: string) => recordLabel(t, key)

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

  const caption = 'text-xs text-muted-foreground'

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
              {canEdit ? (
                <IntakeSummaryButton
                  patientId={patient.id}
                  reload={extra}
                  onOpen={() => setExtra('request')}
                />
              ) : null}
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

        <RecordFacts
          patient={patient}
          facts={facts}
          canEdit={canEdit}
          revealed={revealed}
          onReveal={reveal}
          onHide={() => setRevealed(null)}
          pending={pending}
        />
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

      <RecordCards cards={cards} />

      {tab ? (
        <RecordTabs
          patientId={patient.id}
          tabs={tabs}
          tab={tab}
          total={total}
          totals={totals}
          counts={counts}
          rows={rows}
          financeRows={financeRows}
          today={today}
          order={order}
          tabAction={tabAction}
          notice={notice}
          opening={opening}
        />
      ) : null}
    </div>
  )
}
