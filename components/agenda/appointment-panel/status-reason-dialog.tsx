'use client'
// Janela de Falta e Desmarcado (1.27): o motivo é obrigatório e a observação, opcional. Usada pelo
// painel do atendimento, pelo Editar e pelo Agendar. Substitui a confirmação simples nessas duas
// situações: Esc e "Cancelar" não gravam e o foco volta a quem abriu.
import { useTranslations } from 'next-intl'
import { useEffect, useId, useState } from 'react'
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
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import {
  NOTE_MAX,
  reasonsFor,
  type ReasonStatus,
  type StatusReason,
} from '@/lib/agenda/status-reason'
import { listStatusReasons } from '@/lib/agenda/status-reasons'

export type ReasonChoice = { reasonId: string; label: string; note: string }

export function StatusReasonDialog({
  status,
  patient,
  date,
  time,
  pending = false,
  creating = false,
  initialReasonId = '',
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
  onClose: () => void
  onConfirm: (choice: ReasonChoice) => void
}) {
  const t = useTranslations('agenda.reason')
  const tc = useTranslations('confirmations')
  const ts = useTranslations('shell')
  const clinic = useRenderedClinic()
  const returnFocus = useReturnFocus(true)
  const id = useId()
  const [loaded, setLoaded] = useState<{ reasons: StatusReason[]; failed: boolean } | null>(null)
  const [reasonId, setReasonId] = useState(initialReasonId)
  const [note, setNote] = useState('')

  useEffect(() => {
    let stale = false
    const load = async () => {
      let next = { reasons: [] as StatusReason[], failed: true }
      try {
        const result = await listStatusReasons(clinic)
        next = { reasons: result.reasons, failed: !result.ok }
      } catch {
        // Fica o aviso de falha; nada é gravado sem motivo.
      }
      if (!stale) setLoaded(next)
    }
    void load()
    return () => {
      stale = true
    }
  }, [clinic])

  const options = reasonsFor(loaded?.reasons ?? [], status)
  const chosen = options.find((r) => r.id === reasonId)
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
          <DialogTitle>{t(status === 'no_show' ? 'titleNoShow' : 'titleCancelled')}</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-col gap-1">
              {summary ? <p className="font-bold text-ink">{summary}</p> : null}
              {creating ? null : status === 'no_show' ? (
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

        <fieldset className="flex min-w-0 flex-col gap-1">
          <legend className="mb-1 text-sm font-bold text-ink">
            {t('label')} <span className="font-normal">({t('required')})</span>
          </legend>
          {loaded === null ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t('loading')}
            </p>
          ) : loaded.failed ? (
            <Alert variant="danger">{t('loadError')}</Alert>
          ) : options.length === 0 ? (
            <Alert variant="warn">{t('empty')}</Alert>
          ) : (
            <RadioGroup value={reasonId} onValueChange={setReasonId} className="gap-0">
              {options.map((reason) => (
                <label
                  key={reason.id}
                  htmlFor={`${id}-${reason.id}`}
                  className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"
                >
                  <RadioGroupItem id={`${id}-${reason.id}`} value={reason.id} />
                  {reason.label}
                </label>
              ))}
            </RadioGroup>
          )}
        </fieldset>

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
            disabled={pending || !chosen}
            onClick={() => chosen && onConfirm({ reasonId: chosen.id, label: chosen.label, note })}
          >
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
