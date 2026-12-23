'use client'
// "Esta e as seguintes" (1.42-i): desmarcar ou mudar hora/profissional de todas as Agendadas da mesma
// venda a partir desta marcação. A janela conta quantas são e de que dia a que dia, lendo do banco.
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useId, useState, useTransition } from 'react'
import { ReasonRadios, useStatusReasons } from '@/components/agenda/cancel-fields'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  cancelFollowingAppointments,
  checkFollowingShift,
  getFollowingAppointments,
  shiftFollowingAppointments,
} from '@/lib/agenda/bulk-actions'
import type { AppointmentDetail } from '@/lib/agenda/detail'
import { formatCivilDate } from '@/lib/dates'
import { usePanelError } from './shared'

type Count = { error: string | null; count: number; from: string; to: string }

export function FollowingDialog({
  detail,
  mode,
  onClose,
  onDone,
}: {
  detail: AppointmentDetail
  mode: 'cancel' | 'shift'
  onClose: () => void
  onDone: () => void
}) {
  const t = useTranslations('agenda.bulk')
  const locale = useLocale()
  const clinic = useRenderedClinic()
  const errorText = usePanelError()
  const id = useId()
  const reasons = useStatusReasons('cancelled')
  const [reasonId, setReasonId] = useState('')
  const [time, setTime] = useState('')
  const [professionalId, setProfessionalId] = useState('')
  // O aviso vale só para a hora/profissional com que foi contado; mudou ou esvaziou, some.
  const [busy, setBusy] = useState({ key: '', count: 0, refused: [] as string[] })
  // Recusa do banco (tela velha): conta de novo para dizer as datas.
  const [attempt, setAttempt] = useState(0)
  const busyKey = `${time}|${professionalId}`
  const [found, setFound] = useState<Count | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const cancelling = mode === 'cancel'

  useEffect(() => {
    let stale = false
    getFollowingAppointments(clinic, detail.id)
      .then((r) => ({ error: r.ok ? null : r.error, count: r.count, from: r.from, to: r.to }))
      .catch(() => ({ error: 'generic', count: 0, from: '', to: '' }))
      .then((next) => {
        if (!stale) setFound(next)
      })
    return () => {
      stale = true
    }
  }, [clinic, detail.id])

  useEffect(() => {
    if (cancelling || (!time && !professionalId)) return
    let stale = false
    const key = `${time}|${professionalId}`
    checkFollowingShift(clinic, detail.id, {
      time: time || null,
      professionalId: professionalId || null,
    })
      .then((r) => ({ count: r.busy, refused: r.refused }))
      .catch(() => ({ count: 0, refused: [] as string[] }))
      .then((next) => {
        if (!stale) setBusy({ key, ...next })
      })
    return () => {
      stale = true
    }
  }, [cancelling, clinic, detail.id, time, professionalId, attempt])

  const ready = found !== null && found.error === null && found.count > 0
  const filled = cancelling ? reasonId !== '' : time !== '' || professionalId !== ''
  const refused = !cancelling && busy.key === busyKey ? busy.refused : []

  const run = () =>
    start(async () => {
      let result: { ok: boolean; error: string | null }
      try {
        result = cancelling
          ? await cancelFollowingAppointments(clinic, detail.id, detail.updatedAt, { reasonId })
          : await shiftFollowingAppointments(clinic, detail.id, detail.updatedAt, {
              time: time || null,
              professionalId: professionalId || null,
            })
      } catch {
        result = { ok: false, error: 'generic' }
      }
      if (result.ok) onDone()
      else {
        setError(errorText(result.error))
        setAttempt((n) => n + 1)
      }
    })

  const values = found
    ? {
        count: found.count,
        from: formatCivilDate(found.from, locale, 'dayMonthYear'),
        to: formatCivilDate(found.to, locale, 'dayMonthYear'),
      }
    : null
  return (
    <ConfirmDialog
      title={t(cancelling ? 'followingCancel' : 'followingShift')}
      description={
        found === null
          ? t('loading')
          : values && ready
            ? t(cancelling ? 'cancelConfirm' : 'shiftConfirm', values)
            : (errorText(found.error) ?? t('none'))
      }
      confirmLabel={t(cancelling ? 'cancelAction' : 'shiftAction')}
      confirmDisabled={!ready || !filled || refused.length > 0}
      pending={pending}
      error={error}
      onConfirm={run}
      onClose={onClose}
    >
      {cancelling ? (
        <ReasonRadios reasons={reasons} value={reasonId} onChange={setReasonId} />
      ) : (
        <div className="flex flex-col gap-3">
          <Field>
            <FieldLabel htmlFor={`${id}-time`}>{t('time')}</FieldLabel>
            <Input
              id={`${id}-time`}
              type="time"
              data-testid="follow-time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-professional`}>{t('professional')}</FieldLabel>
            <NativeSelect
              id={`${id}-professional`}
              data-testid="follow-professional"
              value={professionalId}
              onChange={(e) => setProfessionalId(e.target.value)}
            >
              <NativeSelectOption value="">{t('keepProfessional')}</NativeSelectOption>
              {(detail.editOptions?.professionals ?? []).map((p) => (
                <NativeSelectOption key={p.id} value={p.id}>
                  {p.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          {refused.length > 0 && (
            <p role="alert" className="text-sm text-amber-700" data-testid="follow-refused">
              {t('shiftRefused', {
                dates: refused
                  .map((day) => formatCivilDate(day, locale, 'dayMonthYear'))
                  .join(', '),
              })}
            </p>
          )}
          {busy.key === busyKey && busy.count > 0 && (
            <p role="status" className="text-sm text-amber-700" data-testid="follow-busy">
              {t('shiftBusy', { busy: busy.count })}
            </p>
          )}
        </div>
      )}
    </ConfirmDialog>
  )
}
