'use client'
// Janela de Falta e Desmarcado (1.27): o motivo é obrigatório e a observação, opcional. Usada pelo
// painel do atendimento, pelo Editar e pelo Agendar. Substitui a confirmação simples nessas duas
// situações: Esc e "Cancelar" não gravam e o foco volta a quem abriu. Ao desmarcar um atendimento
// que já existe, pergunta quem pediu e diz o que acontece com a sessão ou a cobrança (1.34).
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import { money } from '@/components/finance/shared'
import { useReturnFocus } from '@/components/layout/use-return-focus'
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
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import type { AppointmentDetail } from '@/lib/agenda/detail'
import { lateCancelPreview } from '@/lib/agenda/late-cancel'
import { NOTE_MAX, type ReasonStatus } from '@/lib/agenda/status-reason'
import {
  ReasonRadios,
  RequesterField,
  useStatusReasons,
  WaiverField,
  waiverReady,
  type Requester,
} from '../cancel-fields'
import { useNowIso } from '../use-now'

export type ReasonChoice = {
  reasonId: string
  label: string
  note: string
  requestedBy?: Requester
  waiverNote?: string | null
}

/** O que acontece com a sessão do pacote ou a cobrança avulsa, perdendo ou não. */
function Consequence({ detail, lost }: { detail: AppointmentDetail; lost: boolean }) {
  const t = useTranslations('agenda.late')
  if (detail.chargeKind === 'package' && detail.session) {
    return <p>{t(lost ? 'sessionLost' : 'sessionKept', detail.session)}</p>
  }
  if (detail.chargeKind !== 'single' || !detail.chargeStatus) return null
  const key = lost ? 'chargeStays' : detail.chargeStatus === 'paid' ? 'paid' : 'chargeRemoved'
  // Quem não vê valores lê a mesma frase sem a quantia.
  return (
    <p>
      {detail.entry
        ? t(key, { amount: money(detail.entry.amountCents, detail.money) })
        : t(`${key}Hidden`)}
    </p>
  )
}

export function StatusReasonDialog({
  status,
  patient,
  date,
  time,
  pending = false,
  creating = false,
  initialReasonId = '',
  mode = 'change',
  cancel,
  onClose,
  onConfirm,
}: {
  status: ReasonStatus
  /** Nulo no Agendar antes de escolher o paciente. */
  patient: string | null
  /** 'AAAA-MM-DD' e 'HH:MM'; vazios enquanto o formulário não os tem. */
  date: string
  time: string
  pending?: boolean
  /** No Agendar ainda não há atendimento nem cobrança de que falar. */
  creating?: boolean
  /** "Trocar motivo" (1.36-i): a janela abre com o motivo atual escolhido. */
  initialReasonId?: string
  /** 'swap' = "Trocar motivo": só o motivo muda; sem os avisos de cobrança e de desmarcar. */
  mode?: 'change' | 'swap'
  /** O atendimento que vai ser desmarcado agora; sem ele não se pergunta quem pediu. */
  cancel?: AppointmentDetail
  onClose: () => void
  onConfirm: (choice: ReasonChoice) => void
}) {
  const t = useTranslations('agenda.reason')
  const tl = useTranslations('agenda.late')
  const tc = useTranslations('confirmations')
  const ts = useTranslations('shell')
  const returnFocus = useReturnFocus(true)
  const id = useId()
  const reasons = useStatusReasons(status)
  const [reasonId, setReasonId] = useState(initialReasonId)
  const [note, setNote] = useState('')
  const [requestedBy, setRequestedBy] = useState<Requester | null>(null)
  const [waiver, setWaiver] = useState<string | null>(null)
  const nowIso = useNowIso()

  const swap = mode === 'swap'
  const cancelling = status === 'cancelled' ? cancel : undefined
  const preview =
    cancelling && nowIso
      ? lateCancelPreview(
          cancelling.startsAt,
          cancelling.createdAt,
          nowIso,
          cancelling.cancelDeadlineHours,
        )
      : null
  const late = requestedBy === 'patient' && preview?.late === true
  const canWaive = late && cancelling?.can.waiveLateCancel === true
  const waiverNote = canWaive ? waiver : null
  const lost = late && waiverNote === null

  const chosen = reasons.options.find((r) => r.id === reasonId)
  const ready = chosen && (!cancelling || (requestedBy && waiverReady(waiverNote)))
  const day = date ? `${date.slice(8, 10)}/${date.slice(5, 7)}` : ''
  const summary =
    patient && day && time ? t('summary', { patient, date: day, time }) : (patient ?? '')

  return (
    <Dialog open onOpenChange={(next) => (next || pending ? undefined : onClose())}>
      <DialogContent
        data-testid="appointment-status-confirm"
        data-confirm=""
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        onCloseAutoFocus={returnFocus}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>
            {t(swap ? 'titleSwap' : status === 'no_show' ? 'titleNoShow' : 'titleCancelled')}
          </DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-col gap-1">
              {summary ? <p className="font-bold text-ink">{summary}</p> : null}
              {swap ? (
                <p>{t('swapText')}</p>
              ) : creating ? null : status === 'no_show' ? (
                <>
                  <p>{t('chargeStays')}</p>
                  <p>{t('inReports')}</p>
                </>
              ) : (
                <p>{tc('appointmentCancel.text', { patient: patient ?? '' })}</p>
              )}
            </div>
          </DialogDescription>
        </DialogHeader>

        {cancelling ? (
          <>
            <RequesterField value={requestedBy} onChange={setRequestedBy} />
            {late && preview ? (
              <Alert variant="warn" data-testid="late-cancel-warning">
                <p>
                  {tl('warning', {
                    hours: preview.hoursLeft,
                    deadline: cancelling.cancelDeadlineHours,
                  })}
                </p>
                <Consequence detail={cancelling} lost={lost} />
              </Alert>
            ) : requestedBy ? (
              <div className="text-sm" data-testid="cancel-consequence">
                <Consequence detail={cancelling} lost={false} />
              </div>
            ) : null}
            {canWaive ? <WaiverField value={waiver} onChange={setWaiver} /> : null}
          </>
        ) : null}

        <ReasonRadios reasons={reasons} value={reasonId} onChange={setReasonId} />

        <Field>
          <FieldLabel htmlFor={`${id}-note`}>{t('note')}</FieldLabel>
          <Textarea
            id={`${id}-note`}
            value={note}
            maxLength={NOTE_MAX}
            onChange={(e) => setNote(e.target.value)}
          />
          <FieldDescription>
            {t('noteHint')} {t('noteCount', { count: note.length, max: NOTE_MAX })}
          </FieldDescription>
        </Field>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            {ts('cancel')}
          </Button>
          <Button
            type="button"
            data-testid="appointment-status-confirm-yes"
            disabled={pending || !ready}
            onClick={() => {
              if (!chosen || !ready) return
              onConfirm({
                reasonId: chosen.id,
                label: chosen.label,
                note,
                ...(cancelling && requestedBy
                  ? { requestedBy, waiverNote: waiverNote?.trim() ?? null }
                  : {}),
              })
            }}
          >
            {lost ? tl('cancelLate') : late ? tl('cancelNoLoss') : t(swap ? 'swapAction' : 'save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
