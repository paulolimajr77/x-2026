'use client'
// Aba "Ações": receber, usar em um pacote, situação e lembrete.
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { PackageIcon, WalletIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { money } from '@/components/finance/shared'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { changeAppointmentStatusReason, setAppointmentStatus } from '@/lib/agenda/panel-actions'
import type { AppointmentDetail } from '@/lib/agenda/detail'
import { APPOINTMENT_STATUSES } from '@/lib/agenda/schema'
import type { AppointmentStatus } from '@/lib/agenda/slots'
import { statusAuthorLine } from '@/lib/agenda/status-author'
import { needsReason, reasonLine } from '@/lib/agenda/status-reason'
import { formatInstant } from '@/lib/dates'
import { useDueText } from './finance-tab'
import type { Open } from '.'
import { Reminder } from './reminder'
import { usePanelError } from './shared'
import { StatusReasonDialog, type ReasonChoice } from './status-reason-dialog'

const ACTION = 'h-auto min-h-14 w-full justify-start gap-3 py-2.5 text-left whitespace-normal'

export function ActionsTab({
  detail,
  onOpen,
  onChanged,
}: {
  detail: AppointmentDetail
  onOpen: (open: Open) => void
  onChanged: () => void
}) {
  const t = useTranslations('agenda.panel')
  const ts = useTranslations('agenda.status')
  const clinic = useRenderedClinic()
  const errorText = usePanelError()
  const dueText = useDueText()
  const [result, setResult] = useState<{
    status: AppointmentStatus
    error: string | null
    reason?: boolean
  } | null>(null)
  const [pending, startSaving] = useTransition()
  // Toda troca de situação passa por uma janela (1.26b); Falta e Desmarcado pedem o motivo (1.27).
  const [asking, setAsking] = useState<AppointmentStatus | null>(null)
  // "Trocar motivo" (1.36-i): só o motivo de Falta ou Desmarcado; a situação não muda.
  const [changingReason, setChangingReason] = useState(false)
  const ta = useTranslations('agenda')
  const tc = useTranslations('confirmations')
  const { entry } = detail
  const paid = detail.chargeStatus === 'paid'
  const free = detail.can.status === 'free'
  const { statusChange, lateCancel, lateCancelWaiver, timezone } = detail
  // "Desmarcado fora do prazo por Ana em 15/12 às 04:00 · pedido do paciente" (1.34).
  const author =
    lateCancel && statusChange?.byName
      ? t('lateCancelBy', {
          name: statusChange.byName,
          date: formatInstant(statusChange.at, detail.money.locale, timezone, 'dayMonth'),
          time: formatInstant(statusChange.at, detail.money.locale, timezone, 'time'),
        })
      : statusAuthorLine(statusChange, detail.status, timezone, detail.money.locale, ta)
  const reason = lateCancel
    ? `${ts('late_cancelled')} · ${detail.statusReason.label ?? ta('reason.none')}`
    : reasonLine(detail.status, detail.statusReason.label, ta)

  const change = (status: AppointmentStatus, choice?: ReasonChoice) => {
    setResult(null)
    startSaving(async () => {
      let error: string | null
      try {
        error = (await setAppointmentStatus(clinic, detail.id, status, choice)).error
      } catch {
        error = 'generic'
      }
      setResult({ status, error })
      if (!error) onChanged()
    })
  }

  const swapReason = (choice: { reasonId: string; note: string }) => {
    setResult(null)
    startSaving(async () => {
      let error: string | null
      try {
        error = (
          await changeAppointmentStatusReason(clinic, { appointmentId: detail.id, ...choice })
        ).error
      } catch {
        error = 'generic'
      }
      setResult({ status: detail.status, error, reason: true })
      if (!error) onChanged()
    })
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {entry?.status === 'pending' && detail.can.receive && detail.finance ? (
        <Button type="button" className={ACTION} onClick={() => onOpen('pay')}>
          <WalletIcon aria-hidden="true" />
          <span className="flex min-w-0 flex-col">
            <strong>{t('receive', { amount: money(entry.amountCents, detail.money) })}</strong>
            <span className="text-xs font-normal">{dueText(entry, detail)}</span>
          </span>
        </Button>
      ) : null}

      {detail.can.edit && detail.status !== 'cancelled' ? (
        <Button
          type="button"
          variant="outline"
          className={ACTION}
          disabled={paid}
          onClick={() => onOpen('package')}
        >
          <PackageIcon aria-hidden="true" />
          <span className="flex min-w-0 flex-col">
            <strong>{t('usePackage')}</strong>
            <span className="text-xs font-normal">
              {t(paid ? 'usePackagePaid' : 'usePackageHint')}
            </span>
          </span>
        </Button>
      ) : null}

      {changingReason && needsReason(detail.status) ? (
        <StatusReasonDialog
          status={detail.status}
          patient={detail.patient.name}
          date={detail.date}
          time={detail.time}
          pending={pending}
          initialReasonId={detail.statusReason.id ?? ''}
          onClose={() => setChangingReason(false)}
          onConfirm={(choice) => {
            setChangingReason(false)
            swapReason(choice)
          }}
        />
      ) : null}
      {asking && needsReason(asking) ? (
        <StatusReasonDialog
          status={asking}
          patient={detail.patient.name}
          date={detail.date}
          time={detail.time}
          pending={pending}
          cancel={detail}
          onClose={() => setAsking(null)}
          onConfirm={(choice) => {
            setAsking(null)
            change(asking, choice)
          }}
        />
      ) : asking ? (
        <ConfirmDialog
          testId="appointment-status-confirm"
          title={tc('appointmentStatus.title')}
          description={tc('appointmentStatus.text', {
            patient: detail.patient.name,
            date: `${detail.date.slice(8, 10)}/${detail.date.slice(5, 7)}`,
            time: detail.time,
            status: ts(asking),
          })}
          confirmLabel={tc('appointmentStatus.yes')}
          pending={pending}
          onClose={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null)
            change(asking)
          }}
        />
      ) : null}
      <section className="flex min-w-0 flex-col gap-2" aria-label={t('statusTitle')}>
        <h3 className="font-bold text-ink">{t('statusTitle')}</h3>
        <ToggleGroup
          type="single"
          spacing={0.5}
          value={detail.status}
          disabled={!free || pending}
          onValueChange={(next) => {
            if (next) setAsking(next as AppointmentStatus)
          }}
          aria-label={t('statusTitle')}
          className="grid w-full grid-cols-4 bg-muted p-[3px] max-tab:grid-cols-2"
        >
          {APPOINTMENT_STATUSES.map((status) => (
            <ToggleGroupItem
              key={status}
              value={status}
              variant="segment"
              className="h-10 min-w-0 px-1 max-desk:h-11"
            >
              {ts(status)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {reason ? (
          <div className="text-sm" data-testid="appointment-status-reason">
            <p className="font-bold text-ink">{reason}</p>
            {detail.statusReason.note ? (
              <p className="break-words text-muted-foreground">{detail.statusReason.note}</p>
            ) : null}
          </div>
        ) : null}
        {detail.can.edit && needsReason(detail.status) ? (
          <Button
            type="button"
            variant="outline"
            className="self-start"
            disabled={pending}
            onClick={() => setChangingReason(true)}
          >
            {t('changeReason')}
          </Button>
        ) : null}
        {author ? (
          <p className="text-xs text-muted-foreground" data-testid="appointment-status-author">
            {author}
          </p>
        ) : null}
        {lateCancelWaiver ? (
          <p className="text-xs break-words text-muted-foreground" data-testid="late-cancel-waiver">
            {t('waivedBy', { name: lateCancelWaiver.byName, note: lateCancelWaiver.note })}
          </p>
        ) : null}
        {free ? null : (
          <p className="text-xs text-muted-foreground">
            {t(detail.can.status === 'via_record' ? 'statusViaRecord' : 'statusNone')}
          </p>
        )}
        <div role="status" data-testid="appointment-status-result">
          {result ? (
            <Alert variant={result.error ? 'danger' : 'ok'}>
              {result.error
                ? errorText(result.error)
                : result.reason
                  ? t('reasonSaved')
                  : t('statusSaved', { status: ts(result.status) })}
            </Alert>
          ) : null}
        </div>
      </section>

      {detail.status === 'scheduled' ? <Reminder detail={detail} /> : null}
    </div>
  )
}
