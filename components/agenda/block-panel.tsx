'use client'
// Bloquear horário (doc 12 §46): um período ou uma repetição; num bloqueio existente, editar ou
// excluir "só este" ou "toda a série".
import { useTranslations } from 'next-intl'
import { useId, useState, useTransition } from 'react'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { createBlocks, deleteBlock, updateBlock } from '@/lib/agenda/block-actions'
import { INITIAL_BLOCK_STATE, REASON_MAX, type BlockState } from '@/lib/agenda/block-schema'
import { countBlockOccurrences } from '@/lib/agenda/blocks'
import type { AgendaBlock } from '@/lib/agenda/read'
import { addDaysISO, clockTime, type Professional } from '@/lib/agenda/view'

export type BlockPanelState =
  { kind: 'new'; date: string } | { kind: 'existing'; block: AgendaBlock }

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
const WORKDAYS = [1, 2, 3, 4, 5]
const REASONS = ['lunch', 'meeting', 'course', 'vacation'] as const

const dayText = (date: string) => date.split('-').reverse().join('/')

function initialValues(state: BlockPanelState, professionals: Professional[]) {
  if (state.kind === 'existing') {
    const b = state.block
    return {
      professional_id: b.professionalId,
      reason: b.reason ?? '',
      start_date: b.startDay,
      start_time: clockTime(b.startMin),
      end_date: b.endDay,
      end_time: clockTime(b.endMin),
      from: '12:00',
      to: '13:00',
      from_date: b.startDay,
      until_date: b.startDay,
    }
  }
  return {
    professional_id: professionals[0]?.id ?? '',
    reason: '',
    start_date: state.date,
    start_time: '12:00',
    end_date: state.date,
    end_time: '13:00',
    from: '12:00',
    to: '13:00',
    from_date: state.date,
    until_date: addDaysISO(state.date, 28),
  }
}

export function BlockPanel({
  state,
  today,
  professionals,
  canEdit,
  canDelete,
  onClose,
  onDone,
}: {
  state: BlockPanelState
  today: string
  /** Quem pode ser bloqueado. */
  professionals: Professional[]
  canEdit: boolean
  canDelete: boolean
  onClose: () => void
  /** `count`: quantos bloqueios a ação atingiu (série). */
  onDone: (done: 'created' | 'changed' | 'removed', count?: number) => void
}) {
  const t = useTranslations('agenda.blocks')
  const tw = useTranslations('agenda.weekdaysShort')
  const tc = useTranslations('confirmations')
  const clinic = useRenderedClinic()
  const id = useId()
  const existing = state.kind === 'existing' ? state.block : null
  const [mode, setMode] = useState<'period' | 'repeat'>('period')
  const [values, setValues] = useState(() => initialValues(state, professionals))
  const [weekdays, setWeekdays] = useState<number[]>([])
  const [scope, setScope] = useState<'one' | 'series'>('one')
  const [removing, setRemoving] = useState(false)
  const [result, setResult] = useState<BlockState>(INITIAL_BLOCK_STATE)
  const [pending, startSaving] = useTransition()

  type Name = keyof typeof values
  const set = (changes: Partial<typeof values>) => setValues((v) => ({ ...v, ...changes }))

  const submit = () => {
    const data = new FormData()
    for (const [name, value] of Object.entries(values)) data.set(name, value)
    data.set('mode', mode)
    data.set('scope', scope)
    if (existing) {
      data.set('seen_updated_at', existing.updatedAt)
      data.set('seen_series_updated_at', existing.seriesUpdatedAt ?? '')
    }
    for (const day of weekdays) data.append('weekday', String(day))
    startSaving(async () => {
      let next: BlockState
      try {
        next = existing
          ? await updateBlock(clinic, existing.id, INITIAL_BLOCK_STATE, data)
          : await createBlocks(clinic, INITIAL_BLOCK_STATE, data)
      } catch {
        next = { ok: false, error: 'generic', fieldErrors: {} }
      }
      if (next.ok) onDone(existing ? 'changed' : 'created', next.count)
      else setResult(next)
    })
  }
  const remove = () =>
    startSaving(async () => {
      let next: { ok: boolean; error: string | null; count?: number }
      try {
        next = await deleteBlock(clinic, existing!.id, scope)
      } catch {
        next = { ok: false, error: 'generic' }
      }
      if (next.ok) onDone('removed', next.count)
      else setResult({ ok: false, error: next.error, fieldErrors: {} })
    })

  const errorOf = (field: string) =>
    result.fieldErrors[field] ? (
      <FieldError>{t(`errors.${result.fieldErrors[field]}` as never)}</FieldError>
    ) : null
  const input = (name: Name, label: string, type: 'date' | 'time') => (
    <Field data-invalid={Boolean(result.fieldErrors[name])}>
      <FieldLabel htmlFor={`${id}-${name}`}>{label}</FieldLabel>
      <Input
        id={`${id}-${name}`}
        type={type}
        value={values[name]}
        disabled={!canEdit}
        onChange={(e) => set({ [name]: e.target.value })}
      />
      {errorOf(name)}
    </Field>
  )
  const chip = (label: string, onClick: () => void, pressed?: boolean) => (
    <Button
      key={label}
      type="button"
      size="sm"
      variant={pressed ? 'default' : 'outline'}
      aria-pressed={pressed}
      disabled={!canEdit}
      onClick={onClick}
    >
      {label}
    </Button>
  )

  // "Dia inteiro" e "7 dias" vão da meia-noite à meia-noite.
  const wholeDays = (days: number) =>
    set({
      start_time: '00:00',
      end_date: addDaysISO(values.start_date || today, days),
      end_time: '00:00',
    })
  const oneDay = (date: string) => set({ start_date: date, end_date: date })

  let count: number | null = null
  if (mode === 'repeat') {
    try {
      count = countBlockOccurrences({
        weekdays,
        from: values.from,
        to: values.to,
        startDate: values.from_date,
        endDate: values.until_date,
      })
    } catch {
      count = null
    }
  }
  const name = professionals.find((p) => p.id === values.professional_id)?.name

  return (
    <SidePanel
      open
      onClose={onClose}
      title={existing ? t('editTitle') : t('newTitle')}
      actionLabel={canEdit ? (existing ? t('save') : t('submit')) : undefined}
      onAction={submit}
      actionDisabled={pending}
      cancelLabel={canEdit ? undefined : t('close')}
    >
      <div className="flex flex-col gap-4" data-testid="block-panel">
        {result.error ? (
          <Alert variant="danger" role="alert">
            {t(`errors.${result.error}` as never)}
          </Alert>
        ) : null}
        {existing ? null : (
          <div className="flex gap-2">
            {(['period', 'repeat'] as const).map((key) =>
              chip(t(`tabs.${key}`), () => setMode(key), mode === key),
            )}
          </div>
        )}
        <Field data-invalid={Boolean(result.fieldErrors.professional)}>
          <FieldLabel htmlFor={`${id}-professional`}>{t('professional')}</FieldLabel>
          <NativeSelect
            id={`${id}-professional`}
            value={values.professional_id}
            disabled={!canEdit}
            onChange={(e) => set({ professional_id: e.target.value })}
          >
            {professionals.map((p) => (
              <NativeSelectOption key={p.id} value={p.id}>
                {p.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {errorOf('professional')}
        </Field>

        {mode === 'period' ? (
          <>
            {canEdit ? (
              <div className="flex flex-wrap gap-2" role="group" aria-label={t('shortcuts.label')}>
                {chip(t('shortcuts.today'), () => oneDay(today))}
                {chip(t('shortcuts.tomorrow'), () => oneDay(addDaysISO(today, 1)))}
                {chip(t('shortcuts.allDay'), () => wholeDays(1))}
                {chip(t('shortcuts.week'), () => wholeDays(7))}
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              {input('start_date', t('startDate'), 'date')}
              {input('start_time', t('startTime'), 'time')}
              {input('end_date', t('endDate'), 'date')}
              {input('end_time', t('endTime'), 'time')}
            </div>
            <p className="text-muted-foreground" data-testid="block-summary">
              {t('summary', {
                name: name ?? '',
                start: `${dayText(values.start_date)} ${values.start_time}`,
                end: `${dayText(values.end_date)} ${values.end_time}`,
              })}
            </p>
          </>
        ) : (
          <>
            <Field data-invalid={Boolean(result.fieldErrors.weekdays)}>
              <FieldLabel>{t('weekdays')}</FieldLabel>
              <div className="flex flex-wrap gap-2" role="group" aria-label={t('weekdays')}>
                {WEEKDAYS.map((key, index) => {
                  const day = index + 1
                  const on = weekdays.includes(day)
                  return chip(
                    tw(key),
                    () => setWeekdays(on ? weekdays.filter((d) => d !== day) : [...weekdays, day]),
                    on,
                  )
                })}
                {chip(t('workdays'), () => setWeekdays(WORKDAYS))}
              </div>
              {errorOf('weekdays')}
            </Field>
            <div className="grid grid-cols-2 gap-3">
              {input('from', t('from'), 'time')}
              {input('to', t('to'), 'time')}
              {input('from_date', t('fromDate'), 'date')}
              {input('until_date', t('untilDate'), 'date')}
            </div>
            <p className="text-muted-foreground" data-testid="block-count">
              {count === null ? null : t('count', { count })}
            </p>
          </>
        )}

        <Field data-invalid={Boolean(result.fieldErrors.reason)}>
          <FieldLabel htmlFor={`${id}-reason`}>{t('reason')}</FieldLabel>
          <Input
            id={`${id}-reason`}
            value={values.reason}
            maxLength={REASON_MAX}
            disabled={!canEdit}
            onChange={(e) => set({ reason: e.target.value })}
          />
          <div className="flex flex-wrap gap-2">
            {REASONS.map((key) =>
              chip(t(`reasons.${key}`), () => set({ reason: t(`reasons.${key}`) })),
            )}
          </div>
          <FieldDescription>{t('reasonHint')}</FieldDescription>
          {errorOf('reason')}
        </Field>

        {existing?.seriesId ? (
          <Field>
            <FieldLabel htmlFor={`${id}-scope`}>{t('scope.label')}</FieldLabel>
            <NativeSelect
              id={`${id}-scope`}
              value={scope}
              onChange={(e) => {
                setScope(e.target.value as 'one' | 'series')
              }}
            >
              <NativeSelectOption value="one">{t('scope.one')}</NativeSelectOption>
              <NativeSelectOption value="series">{t('scope.series')}</NativeSelectOption>
            </NativeSelect>
            <FieldDescription>{t('scope.hint')}</FieldDescription>
          </Field>
        ) : null}

        {removing ? (
          <ConfirmDialog
            testId="block-confirm"
            title={tc('blockDelete.title')}
            description={tc(
              existing?.seriesId && scope === 'series'
                ? 'blockDelete.textSeries'
                : 'blockDelete.text',
            )}
            confirmLabel={tc('blockDelete.yes')}
            pending={pending}
            onClose={() => setRemoving(false)}
            onConfirm={() => {
              setRemoving(false)
              remove()
            }}
          />
        ) : null}

        {canDelete ? (
          <Button
            type="button"
            variant="outline"
            className="self-start text-danger"
            disabled={pending}
            onClick={() => setRemoving(true)}
          >
            {t('remove')}
          </Button>
        ) : null}
      </div>
    </SidePanel>
  )
}
