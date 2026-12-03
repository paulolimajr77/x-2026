'use client'
import { ChevronRight } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useActionState, useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Toggle } from '@/components/ui/toggle'
import { saveBusinessHours } from '@/lib/clinic/hours-actions'
import { HOURS_SHORTCUTS, INITIAL_HOURS_STATE, type HoursFormState } from '@/lib/clinic/hours'

export type DayView = { weekday: number; is_open: boolean; opens: string; closes: string }

/**
 * Horário de funcionamento: um cartão que abre por dia da semana (Aberto/Fechado, início, fim e
 * atalhos). Um único botão salva os sete dias.
 */
export function HoursCard({ days, canEdit }: { days: DayView[]; canEdit: boolean }) {
  const t = useTranslations('hours')
  const clinic = useRenderedClinic()
  const [rows, setRows] = useState(days)
  const [state, formAction, pending] = useActionState<HoursFormState, FormData>(
    (_prev, form) => saveBusinessHours(clinic, _prev, form),
    INITIAL_HOURS_STATE,
  )
  const patch = (weekday: number, change: Partial<DayView>) =>
    setRows((list) => list.map((d) => (d.weekday === weekday ? { ...d, ...change } : d)))

  return (
    <section data-testid="card-hours" aria-labelledby="hours-title" className="min-w-0">
      <h2 id="hours-title" className="sr-only">
        {t('hoursCard.title')}
      </h2>
      <form action={formAction} onSubmit={keepValues(formAction)} className="flex flex-col gap-2">
        {rows.map((d) => {
          const errEnd = state.fieldErrors[`closes_${d.weekday}`]
          const errStart = state.fieldErrors[`opens_${d.weekday}`]
          return (
            <details
              key={d.weekday}
              data-testid={`day-${d.weekday}`}
              className="group rounded-box border bg-card"
              open={Boolean(errEnd || errStart) || undefined}
            >
              <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-box px-3.5 py-2.5 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 flex-1 font-bold text-ink">
                  {t(`days.${d.weekday}` as never)}
                </span>
                <Badge variant={d.is_open ? 'brand' : 'neutral'}>
                  {d.is_open ? `${d.opens} – ${d.closes}` : t('hoursCard.closed')}
                </Badge>
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 flex-none transition-transform group-open:rotate-90"
                />
              </summary>
              <div className="flex flex-col gap-3 border-t px-3.5 py-3.5">
                <input type="hidden" name={`open_${d.weekday}`} value={String(d.is_open)} />
                <div
                  className="flex gap-2"
                  role="group"
                  aria-label={t(`days.${d.weekday}` as never)}
                >
                  {[true, false].map((value) => (
                    <Toggle
                      key={String(value)}
                      variant="choice"
                      disabled={!canEdit}
                      pressed={d.is_open === value}
                      onPressedChange={() =>
                        patch(d.weekday, {
                          is_open: value,
                          ...(value && !d.opens ? { opens: '08:00', closes: '18:00' } : {}),
                        })
                      }
                    >
                      {value ? t('hoursCard.open') : t('hoursCard.closed')}
                    </Toggle>
                  ))}
                </div>
                {d.is_open ? (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="flex min-w-0 flex-col gap-1.5">
                        <Label htmlFor={`opens_${d.weekday}`}>{t('hoursCard.start')}</Label>
                        <Input
                          id={`opens_${d.weekday}`}
                          name={`opens_${d.weekday}`}
                          type="time"
                          value={d.opens}
                          disabled={!canEdit}
                          aria-invalid={errStart ? true : undefined}
                          onChange={(e) => patch(d.weekday, { opens: e.target.value })}
                        />
                      </div>
                      <div className="flex min-w-0 flex-col gap-1.5">
                        <Label htmlFor={`closes_${d.weekday}`}>{t('hoursCard.end')}</Label>
                        <Input
                          id={`closes_${d.weekday}`}
                          name={`closes_${d.weekday}`}
                          type="time"
                          value={d.closes}
                          disabled={!canEdit}
                          aria-invalid={errEnd ? true : undefined}
                          onChange={(e) => patch(d.weekday, { closes: e.target.value })}
                        />
                      </div>
                    </div>
                    {errStart || errEnd ? (
                      <p role="alert" className="text-xs text-destructive">
                        {t(`errors.${errEnd ?? errStart}` as never)}
                      </p>
                    ) : null}
                    {canEdit ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-muted-foreground">
                          {t('hoursCard.shortcuts')}
                        </span>
                        {HOURS_SHORTCUTS.map(([a, b]) => (
                          <Button
                            key={`${a}-${b}`}
                            type="button"
                            variant="outline"
                            size="xs"
                            className="rounded-full"
                            onClick={() => patch(d.weekday, { opens: a, closes: b })}
                          >
                            {a}–{b}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            </details>
          )
        })}
        {state.error ? (
          <Alert variant="danger">
            {t.has(`errors.${state.error}` as never)
              ? t(`errors.${state.error}` as never)
              : t('errors.generic')}
          </Alert>
        ) : null}
        {state.ok ? (
          <Alert variant="ok" role="status">
            {t('hoursCard.saved')}
          </Alert>
        ) : null}
        {canEdit ? (
          <div>
            <Button type="submit" variant="outline" disabled={pending}>
              {pending ? t('hoursCard.saving') : t('hoursCard.save')}
            </Button>
          </div>
        ) : null}
      </form>
    </section>
  )
}
