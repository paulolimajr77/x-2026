'use client'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { SidePanel } from '@/components/layout/SidePanel'
import type { DayView } from '@/components/settings/hours/HoursCard'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { INITIAL_HOURS_STATE, WEEKDAYS, type HoursFormState } from '@/lib/clinic/hours'
import {
  clearProfessionalHours,
  saveProfessionalHours,
} from '@/lib/clinic/professional-hours-actions'
import type { ProfessionalPeriodView } from '@/lib/clinic/professional-hours'
import { ProfessionalDayCard, type DayPeriod } from './ProfessionalDayCard'

type Days = Record<number, DayPeriod[]>

const toMin = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
const fromMin = (min: number) =>
  min >= 24 * 60
    ? '23:59'
    : `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

/** Um período por dia aberto da clínica; dia fechado fica sem período. */
const copyClinic = (clinic: DayView[]): Days =>
  Object.fromEntries(
    WEEKDAYS.map((wd) => {
      const c = clinic.find((d) => d.weekday === wd)
      return [wd, c?.is_open && c.opens && c.closes ? [{ opens: c.opens, closes: c.closes }] : []]
    }),
  )

const fromSaved = (periods: ProfessionalPeriodView[]): Days =>
  Object.fromEntries(
    WEEKDAYS.map((wd) => [
      wd,
      periods.filter((p) => p.weekday === wd).map(({ opens, closes }) => ({ opens, closes })),
    ]),
  )

/**
 * Horário de atendimento de um profissional de saúde (1.45): chave "Usar horário próprio" e, ligada,
 * os 7 dias com períodos. Nada grava antes de "Salvar horário"; desligar pede confirmação.
 * Sem formulário próprio (a seção também vive dentro do painel "Editar", que já é um formulário).
 */
export type HoursData = {
  /** Períodos gravados; undefined = horário próprio desligado. */
  saved: ProfessionalPeriodView[] | undefined
  /** Horário da clínica: de onde nasce o preenchimento ao ligar. */
  clinicDays: DayView[]
  canEdit: boolean
}

export function ProfessionalHoursSection({
  userId,
  name,
  saved,
  clinicDays,
  canEdit,
}: HoursData & { userId: string; name: string }) {
  const t = useTranslations('team.hours')
  const clinic = useRenderedClinic()
  const [enabled, setEnabled] = useState(saved !== undefined)
  const [persisted, setPersisted] = useState(saved !== undefined)
  const [days, setDays] = useState<Days>(() => fromSaved(saved ?? []))
  const [openDays, setOpenDays] = useState<number[]>([])
  const [confirming, setConfirming] = useState(false)
  const [result, setResult] = useState<HoursFormState>(INITIAL_HOURS_STATE)
  const [saveOk, setSaveOk] = useState(false)
  const [pending, startTransition] = useTransition()
  const text = (code: string) =>
    t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic')

  const edit = (wd: number, next: DayPeriod[]) => {
    setDays((d) => ({ ...d, [wd]: next }))
    setSaveOk(false)
  }
  const add = (wd: number) => {
    const list = days[wd] ?? []
    const last = list.at(-1)
    const c = clinicDays.find((d) => d.weekday === wd)
    const next = last
      ? { opens: fromMin(toMin(last.closes) + 60), closes: fromMin(toMin(last.closes) + 120) }
      : c?.is_open && c.opens && c.closes
        ? { opens: c.opens, closes: c.closes }
        : { opens: '08:00', closes: '12:00' }
    edit(wd, [...list, next])
  }

  const turnOn = () => {
    setDays(copyClinic(clinicDays))
    setEnabled(true)
    setSaveOk(false)
  }
  const turnOff = () =>
    startTransition(async () => {
      const r = await clearProfessionalHours(clinic, userId)
      setConfirming(false)
      if (!r.ok) return setResult(r)
      setResult(INITIAL_HOURS_STATE)
      setEnabled(false)
      setPersisted(false)
      setDays({})
    })
  const onSwitch = () => {
    if (!enabled) turnOn()
    else if (persisted) setConfirming(true)
    else setEnabled(false)
  }

  const save = () =>
    startTransition(async () => {
      const form = new FormData()
      const periods = WEEKDAYS.flatMap((weekday) =>
        (days[weekday] ?? []).map((p) => ({ weekday, ...p })),
      )
      form.set('periods', JSON.stringify(periods))
      const r = await saveProfessionalHours(clinic, userId, INITIAL_HOURS_STATE, form)
      setResult(r)
      setSaveOk(r.ok)
      if (r.ok) setPersisted(true)
      else {
        const bad = Object.keys(r.fieldErrors).map((key) => Number(key.split('_')[1]))
        setOpenDays((list) => [...new Set([...list, ...bad])])
      }
    })

  const fieldErrors = Object.fromEntries(
    Object.entries(result.fieldErrors).map(([key, code]) => [key, text(code)]),
  )

  return (
    <section data-testid="prof-hours" className="flex min-w-0 flex-col gap-3">
      <h3 className="font-semibold text-ink">{t('title')}</h3>
      {canEdit ? (
        <div className="flex items-center gap-3">
          <Switch
            id={`prof-hours-${userId}`}
            data-testid="prof-hours-toggle"
            checked={enabled}
            disabled={pending}
            onCheckedChange={onSwitch}
          />
          <Label htmlFor={`prof-hours-${userId}`}>{t('toggle')}</Label>
        </div>
      ) : null}
      {!enabled ? <p className="text-sm text-muted-foreground">{t('off')}</p> : null}
      {!canEdit ? <p className="text-xs text-muted-foreground">{t('readOnly')}</p> : null}
      {enabled ? (
        <div className="flex flex-col gap-2">
          {WEEKDAYS.map((wd) => (
            <ProfessionalDayCard
              key={wd}
              weekday={wd}
              periods={days[wd] ?? []}
              open={openDays.includes(wd)}
              canEdit={canEdit}
              errors={fieldErrors}
              onToggle={() =>
                setOpenDays((list) =>
                  list.includes(wd) ? list.filter((d) => d !== wd) : [...list, wd],
                )
              }
              onChange={(i, change) =>
                edit(
                  wd,
                  (days[wd] ?? []).map((p, j) => (j === i ? { ...p, ...change } : p)),
                )
              }
              onAdd={() => add(wd)}
              onRemove={(i) =>
                edit(
                  wd,
                  (days[wd] ?? []).filter((_, j) => j !== i),
                )
              }
            />
          ))}
        </div>
      ) : null}
      {result.error ? <Alert variant="danger">{text(result.error)}</Alert> : null}
      {saveOk ? (
        <Alert variant="ok" role="status" data-testid="prof-hours-saved">
          {t('saved')}
        </Alert>
      ) : null}
      {canEdit && enabled ? (
        <div>
          <Button
            type="button"
            variant="outline"
            data-testid="prof-hours-save"
            disabled={pending}
            onClick={save}
          >
            {pending ? t('saving') : t('save')}
          </Button>
        </div>
      ) : null}
      {confirming ? (
        <ConfirmDialog
          testId="prof-hours-confirm"
          title={t('confirmTitle')}
          description={t('confirmText', { name })}
          confirmLabel={t('turnOff')}
          pending={pending}
          onClose={() => setConfirming(false)}
          onConfirm={turnOff}
        />
      ) : null}
    </section>
  )
}

/** Painel lateral só com o horário (botão "Horário" da lista, para quem vê a equipe). */
export function ProfessionalHoursPanel({
  userId,
  name,
  hours,
  onClose,
}: {
  userId: string
  name: string
  hours: HoursData
  onClose: () => void
}) {
  const t = useTranslations('team.hours')
  const ts = useTranslations('shell')
  return (
    <SidePanel open onClose={onClose} title={t('title')} subtitle={name} cancelLabel={ts('close')}>
      <ProfessionalHoursSection userId={userId} name={name} {...hours} />
    </SidePanel>
  )
}
