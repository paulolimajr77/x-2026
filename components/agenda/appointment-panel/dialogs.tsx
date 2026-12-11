'use client'
// "Atribuir responsável pela venda" e "Excluir atendimento".
import { useTranslations } from 'next-intl'
import { useId, useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import type { PanelResult } from '@/lib/agenda/action-helpers'
import { deleteAppointment, setAppointmentSalesOwner } from '@/lib/agenda/panel-actions'
import type { AppointmentDetail } from '@/lib/agenda/detail'
import { dayText, usePanelError } from './shared'

const REASON_MIN = 5
const REASON_MAX = 200

function useSave(run: () => Promise<PanelResult>, onDone: () => void) {
  const [error, setError] = useState<string | null>(null)
  const [pending, startSaving] = useTransition()
  const save = () =>
    startSaving(async () => {
      let result: PanelResult
      try {
        result = await run()
      } catch {
        result = { ok: false, error: 'generic' }
      }
      if (result.ok) onDone()
      else setError(result.error)
    })
  return { error, pending, save }
}

/** A equipe ativa, mais o responsável atual mesmo que já não esteja nela. */
export function ownerChoices(detail: AppointmentDetail) {
  const { members, salesOwner } = detail
  return salesOwner && !members.some((m) => m.id === salesOwner.id)
    ? [...members, salesOwner]
    : members
}

export function OwnerDialog({
  detail,
  onClose,
}: {
  detail: AppointmentDetail
  onClose: () => void
}) {
  const t = useTranslations('agenda.panel')
  const clinic = useRenderedClinic()
  const errorText = usePanelError()
  const id = useId()
  const [owner, setOwner] = useState(detail.salesOwner?.id ?? '')
  const { error, pending, save } = useSave(
    () => setAppointmentSalesOwner(clinic, detail.id, detail.updatedAt, owner || null),
    onClose,
  )
  return (
    <CenterDialog
      title={t('assignOwner')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('remove.cancel')}
          </Button>
          <Button type="button" disabled={pending} onClick={save}>
            {t('ownerSave')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <Alert variant="danger">{errorText(error)}</Alert> : null}
        <Field>
          <FieldLabel htmlFor={id}>{t('owner')}</FieldLabel>
          <NativeSelect id={id} value={owner} onChange={(e) => setOwner(e.target.value)}>
            <NativeSelectOption value="">{t('noOwner')}</NativeSelectOption>
            {ownerChoices(detail).map((m) => (
              <NativeSelectOption key={m.id} value={m.id}>
                {m.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <FieldDescription>{t('ownerHint')}</FieldDescription>
        </Field>
      </div>
    </CenterDialog>
  )
}

export function DeleteDialog({
  detail,
  onClose,
  onDeleted,
}: {
  detail: AppointmentDetail
  onClose: () => void
  onDeleted: () => void
}) {
  const t = useTranslations('agenda.panel.remove')
  const clinic = useRenderedClinic()
  const errorText = usePanelError()
  const id = useId()
  const paid = detail.chargeStatus === 'paid'
  // Marcação Realizada só se elimina com motivo (o banco confere de novo).
  const needsReason = detail.status === 'done'
  const [reason, setReason] = useState('')
  const { error, pending, save } = useSave(
    () => deleteAppointment(clinic, detail.id, detail.updatedAt, needsReason ? reason : undefined),
    onDeleted,
  )
  return (
    <CenterDialog
      title={t('title')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('cancel')}
          </Button>
          {paid ? null : (
            <Button
              type="button"
              variant="destructive"
              disabled={pending || (needsReason && reason.trim().length < REASON_MIN)}
              onClick={save}
              data-testid="appointment-remove-confirm"
            >
              {t('confirm')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <Alert variant="danger">{errorText(error)}</Alert> : null}
        <p className="break-words">
          {paid
            ? t('paid')
            : t('text', { patient: detail.patient.name, date: dayText(detail), time: detail.time })}
        </p>
        {needsReason && !paid ? (
          <Field>
            <FieldLabel htmlFor={id}>{t('reason')}</FieldLabel>
            <Textarea
              id={id}
              value={reason}
              maxLength={REASON_MAX}
              onChange={(e) => setReason(e.target.value)}
              data-testid="appointment-remove-reason"
            />
            <FieldDescription>{t('reasonHint')}</FieldDescription>
          </Field>
        ) : null}
      </div>
    </CenterDialog>
  )
}
