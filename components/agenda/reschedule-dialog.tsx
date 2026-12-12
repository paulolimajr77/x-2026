'use client'
// Remarcar dentro da janela do prazo (1.34): antes de gravar, pergunta quem pediu. A pedido do
// paciente e fora do prazo, a original conta como usada e o banco cria outra; senão só move. Abre
// quando a ação devolve lateRescheduleNeedsChoice (arrastar na grade ou salvar no Editar).
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { useReturnFocus } from '@/components/layout/use-return-focus'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { AppointmentDetail } from '@/lib/agenda/detail'
import { lateCancelPreview } from '@/lib/agenda/late-cancel'
import { getAppointmentDetail } from '@/lib/agenda/panel-actions'
import type { RescheduleChoice } from '@/lib/agenda/schema'
import { formatCivilDate } from '@/lib/dates'
import {
  ReasonRadios,
  RequesterField,
  useStatusReasons,
  WaiverField,
  waiverReady,
  type Requester,
} from './cancel-fields'
import { useNowIso } from './use-now'

export function RescheduleDialog({
  appointmentId,
  to,
  pending = false,
  onClose,
  onConfirm,
}: {
  appointmentId: string
  /** O dia ('AAAA-MM-DD') e a hora ('HH:MM') novos. */
  to: { date: string; time: string }
  pending?: boolean
  onClose: () => void
  onConfirm: (choice: RescheduleChoice) => void
}) {
  const t = useTranslations('agenda.reschedule')
  const tl = useTranslations('agenda.late')
  const ts = useTranslations('shell')
  const locale = useLocale()
  const clinic = useRenderedClinic()
  const returnFocus = useReturnFocus(true)
  const reasons = useStatusReasons('cancelled')
  const nowIso = useNowIso()
  const [loaded, setLoaded] = useState<{ detail: AppointmentDetail | null } | null>(null)
  const [requestedBy, setRequestedBy] = useState<Requester | null>(null)
  const [waiver, setWaiver] = useState<string | null>(null)
  const [reasonId, setReasonId] = useState('')

  useEffect(() => {
    let stale = false
    const load = async () => {
      let detail: AppointmentDetail | null = null
      try {
        detail = (await getAppointmentDetail(clinic, appointmentId)).detail
      } catch {
        // Fica o aviso de falha; nada é gravado.
      }
      if (!stale) setLoaded({ detail })
    }
    void load()
    return () => {
      stale = true
    }
  }, [clinic, appointmentId])

  const detail = loaded?.detail ?? null
  const preview =
    detail && nowIso
      ? lateCancelPreview(detail.startsAt, detail.createdAt, nowIso, detail.cancelDeadlineHours)
      : null
  const late = requestedBy === 'patient' && preview?.late === true
  const canWaive = late && detail?.can.waiveLateCancel === true
  const waiverNote = canWaive ? waiver : null
  const lost = late && waiverNote === null
  const ready =
    preview !== null &&
    requestedBy !== null &&
    waiverReady(waiverNote) &&
    (!lost || reasons.options.some((r) => r.id === reasonId))

  const day = (date: string) => formatCivilDate(date, locale, 'weekdayDayMonth')
  const from = detail ? day(detail.date) : ''
  const next = day(to.date)

  const consequence = () => {
    if (!detail) return null
    if (detail.chargeKind === 'package' && detail.session) {
      const { number, total } = detail.session
      return t('usedSession', {
        from,
        to: next,
        fromTime: detail.time,
        toTime: to.time,
        number,
        total,
      })
    }
    return t(detail.chargeKind === 'single' ? 'usedCharge' : 'usedOther', {
      from,
      to: next,
      fromTime: detail.time,
      toTime: to.time,
    })
  }

  return (
    <Dialog open onOpenChange={(open) => (open || pending ? undefined : onClose())}>
      <DialogContent
        data-testid="reschedule-dialog"
        data-confirm=""
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        onCloseAutoFocus={returnFocus}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription asChild>
            <div>
              {detail ? (
                <p className="font-bold text-ink">
                  {t('move', {
                    service: detail.service.name,
                    from: `${from} ${detail.time}`,
                    to: `${next} ${to.time}`,
                  })}
                </p>
              ) : loaded ? null : (
                <p role="status">{t('loading')}</p>
              )}
            </div>
          </DialogDescription>
        </DialogHeader>

        {loaded && !detail ? <Alert variant="danger">{t('loadError')}</Alert> : null}

        {detail && preview ? (
          <>
            {preview.late ? (
              <Alert variant="warn" data-testid="late-cancel-warning">
                <p>
                  {t('window', { hours: preview.hoursLeft, deadline: detail.cancelDeadlineHours })}
                </p>
                {lost ? <p>{consequence()}</p> : null}
              </Alert>
            ) : null}
            <RequesterField value={requestedBy} onChange={setRequestedBy} />
            {canWaive ? <WaiverField value={waiver} onChange={setWaiver} /> : null}
            {lost ? (
              <ReasonRadios reasons={reasons} value={reasonId} onChange={setReasonId} />
            ) : null}
          </>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            {ts('cancel')}
          </Button>
          <Button
            type="button"
            data-testid="reschedule-confirm"
            disabled={pending || !ready}
            onClick={() => {
              if (!requestedBy) return
              onConfirm({
                requestedBy,
                waiverNote: waiverNote?.trim() ?? null,
                reasonId: lost ? reasonId : null,
              })
            }}
          >
            {tl(lost ? 'rescheduleLate' : late ? 'rescheduleNoLoss' : 'reschedule')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
