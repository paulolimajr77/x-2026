'use client'
// Aba "Ações": receber, usar em um pacote, situação e lembrete.
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { PackageIcon, WalletIcon } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { methodChoices, money, useFinanceText } from '@/components/finance/shared'
import { useNowIso } from '@/components/agenda/use-now'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { holdLabel } from '@/lib/agenda/booking-payment'
import {
  changeAppointmentStatusReason,
  confirmWithoutPayment,
  setAppointmentStatus,
} from '@/lib/agenda/panel-actions'
import type { AppointmentDetail } from '@/lib/agenda/detail'
import { PICKABLE_STATUSES } from '@/lib/agenda/schema'
import type { AppointmentStatus } from '@/lib/agenda/slots'
import { statusAuthorLine } from '@/lib/agenda/status-author'
import { needsReason, reasonLine } from '@/lib/agenda/status-reason'
import { formatInstant } from '@/lib/dates'
import { markEntryPaid } from '@/lib/finance/actions'
import { INITIAL_FINANCE_STATE } from '@/lib/finance/schema'
import { useDueText } from './finance-tab'
import type { Open } from '.'
import { Reminder } from './reminder'
import { usePanelError } from './shared'
import { StatusReasonDialog, type ReasonChoice } from './status-reason-dialog'

/**
 * As situações que o painel oferece: Aguardando pagamento só sai pelo pagamento (ou pela exceção),
 * então Realizado e Falta não são oferecidos; Agendado vem do banco depois do pagamento.
 */
export const offeredStatuses = (status: AppointmentStatus): readonly AppointmentStatus[] =>
  status === 'pending_payment' ? ['pending_payment', 'cancelled'] : PICKABLE_STATUSES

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
  const locale = useLocale()
  const nowIso = useNowIso()
  const { message } = useFinanceText()
  const awaiting = detail.status === 'pending_payment'
  const [payMethod, setPayMethod] = useState('')
  const [withoutNote, setWithoutNote] = useState<string | null>(null)
  const [withoutError, setWithoutError] = useState<string | null>(null)
  const [payError, setPayError] = useState<string | null>(null)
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
  // "Confirmado por Ana em 15/12 às 14:30": o pagamento (ou a exceção) fez a marcação passar a Agendada.
  const confirmed =
    detail.status === 'scheduled' &&
    statusChange?.byName &&
    (detail.bookedWithoutPayment || detail.parts.some((p) => p.entry.status === 'paid'))
      ? t('confirmedBy', {
          name: statusChange.byName,
          date: formatInstant(statusChange.at, detail.money.locale, timezone, 'dayMonth'),
          time: formatInstant(statusChange.at, detail.money.locale, timezone, 'time'),
        })
      : null
  const hold = awaiting && detail.holdUntil && nowIso ? holdLabel(detail.holdUntil, nowIso) : null
  const receiveNow = () => {
    if (!entry) return
    setPayError(null)
    startSaving(async () => {
      const form = new FormData()
      form.set('paid_method', payMethod)
      form.set('paid_day', detail.today)
      let error: string | null
      try {
        error = (await markEntryPaid(clinic, entry.id, INITIAL_FINANCE_STATE, form)).error
      } catch {
        error = 'generic'
      }
      if (error) setPayError(error)
      else onChanged()
    })
  }
  const confirmWithout = () => {
    const note = (withoutNote ?? '').trim()
    if (note.length < 5 || note.length > 200) {
      setWithoutError('invalidPaymentNote')
      return
    }
    setWithoutError(null)
    startSaving(async () => {
      let error: string | null
      try {
        error = (await confirmWithoutPayment(clinic, detail.id, detail.updatedAt, note)).error
      } catch {
        error = 'generic'
      }
      if (error) setWithoutError(error)
      else {
        setWithoutNote(null)
        onChanged()
      }
    })
  }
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
      {awaiting ? (
        <Alert variant="warn" data-testid="pending-payment-banner">
          {hold
            ? hold.expired
              ? t('holdExpired')
              : t('holdUntil', {
                  time: formatInstant(detail.holdUntil ?? '', locale, timezone, 'time'),
                  left: ta('duration', { hours: hold.hours, minutes: hold.minutes }).trim(),
                })
            : ts('pending_payment')}
        </Alert>
      ) : null}
      {awaiting && entry?.status === 'pending' && detail.can.receive && detail.finance ? (
        <div className="flex min-w-0 flex-col gap-2">
          <NativeSelect
            data-testid="pay-now-method"
            aria-label={ta('schedule.booking.method')}
            value={payMethod}
            onChange={(e) => setPayMethod(e.target.value)}
          >
            <NativeSelectOption value="">{ta('schedule.booking.method')}</NativeSelectOption>
            {methodChoices(detail.finance.methods, null).map((m) => (
              <NativeSelectOption key={m.key} value={m.key}>
                {m.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <Button
            type="button"
            className={ACTION}
            data-testid="receive-deposit"
            disabled={pending}
            onClick={receiveNow}
          >
            <WalletIcon aria-hidden="true" />
            <span className="flex min-w-0 flex-col">
              <strong>
                {t(detail.parts[0]?.part === 'deposit' ? 'receiveDeposit' : 'receive', {
                  amount: money(entry.amountCents, detail.money),
                })}
              </strong>
            </span>
          </Button>
          {payError ? <Alert variant="danger">{message(payError)}</Alert> : null}
        </div>
      ) : null}
      {awaiting && detail.can.bookWithoutPayment ? (
        <Button
          type="button"
          variant="outline"
          className={ACTION}
          data-testid="confirm-without-payment"
          disabled={pending}
          onClick={() => setWithoutNote('')}
        >
          <span className="flex min-w-0 flex-col">
            <strong>{t('confirmWithoutPayment')}</strong>
            <span className="text-xs font-normal">{t('confirmWithoutPaymentHint')}</span>
          </span>
        </Button>
      ) : null}
      {withoutNote !== null ? (
        <ConfirmDialog
          testId="confirm-without-payment-dialog"
          title={t('withoutPayment.title')}
          description={t('withoutPayment.text', {
            patient: detail.patient.name,
            date: `${detail.date.slice(8, 10)}/${detail.date.slice(5, 7)}`,
            time: detail.time,
          })}
          confirmLabel={t('withoutPayment.yes')}
          pending={pending}
          error={errorText(withoutError)}
          onClose={() => {
            setWithoutNote(null)
            setWithoutError(null)
          }}
          onConfirm={confirmWithout}
        >
          <label className="flex flex-col gap-1 text-sm font-semibold">
            {t('withoutPayment.note')}
            <Textarea
              data-testid="confirm-without-payment-note"
              rows={2}
              maxLength={200}
              value={withoutNote}
              onChange={(e) => setWithoutNote(e.target.value)}
            />
          </label>
        </ConfirmDialog>
      ) : null}
      {!awaiting && entry?.status === 'pending' && detail.can.receive && detail.finance ? (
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
          mode="swap"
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
          {offeredStatuses(detail.status).map((status) => (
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
        {confirmed ? (
          <p className="text-xs text-muted-foreground" data-testid="booking-confirmed-by">
            {confirmed}
          </p>
        ) : author ? (
          <p className="text-xs text-muted-foreground" data-testid="appointment-status-author">
            {author}
          </p>
        ) : null}
        {detail.bookedWithoutPayment ? (
          <p
            className="text-xs break-words text-muted-foreground"
            data-testid="booked-without-payment"
          >
            {t('bookedWithoutPayment', {
              name: detail.bookedWithoutPayment.byName,
              note: detail.bookedWithoutPayment.note,
            })}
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
