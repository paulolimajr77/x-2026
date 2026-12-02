'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useState } from 'react'
import { saveBusinessHours } from '@/lib/clinic/hours-actions'
import { HOURS_SHORTCUTS, INITIAL_HOURS_STATE, type HoursFormState } from '@/lib/clinic/hours'

export type DayView = { weekday: number; is_open: boolean; opens: string; closes: string }

const inputClass =
  'mt-1 w-full rounded-md border bg-card px-3 py-2 text-sm text-ink aria-[invalid=true]:border-destructive disabled:opacity-60'

/**
 * Cartão "Horário de funcionamento": uma sanfona por dia da semana (Aberto/Fechado, início,
 * fim e atalhos). Um único botão salva os sete dias.
 */
export function HoursCard({ days, canEdit }: { days: DayView[]; canEdit: boolean }) {
  const t = useTranslations('hours')
  const [rows, setRows] = useState(days)
  const [state, formAction, pending] = useActionState<HoursFormState, FormData>(
    (_prev, form) => saveBusinessHours(_prev, form),
    INITIAL_HOURS_STATE,
  )
  const patch = (weekday: number, change: Partial<DayView>) =>
    setRows((list) => list.map((d) => (d.weekday === weekday ? { ...d, ...change } : d)))

  return (
    <section data-testid="card-hours" className="rounded-lg border bg-card p-4">
      <h3 className="text-base font-semibold text-ink">{t('hoursCard.title')}</h3>
      <form action={formAction} className="mt-3 flex flex-col gap-2">
        {rows.map((d) => {
          const errEnd = state.fieldErrors[`closes_${d.weekday}`]
          const errStart = state.fieldErrors[`opens_${d.weekday}`]
          return (
            <details
              key={d.weekday}
              data-testid={`day-${d.weekday}`}
              className="rounded-md border"
              open={Boolean(errEnd || errStart) || undefined}
            >
              <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="font-medium text-ink">{t(`days.${d.weekday}` as never)}</span>
                <span className="text-muted-foreground">
                  {d.is_open ? `${d.opens} – ${d.closes}` : t('hoursCard.closed')}
                </span>
              </summary>
              <div className="flex flex-col gap-3 border-t px-3 py-3">
                <input type="hidden" name={`open_${d.weekday}`} value={String(d.is_open)} />
                <div
                  className="flex gap-2"
                  role="group"
                  aria-label={t(`days.${d.weekday}` as never)}
                >
                  {[true, false].map((value) => (
                    <button
                      key={String(value)}
                      type="button"
                      disabled={!canEdit}
                      aria-pressed={d.is_open === value}
                      onClick={() =>
                        patch(d.weekday, {
                          is_open: value,
                          ...(value && !d.opens ? { opens: '08:00', closes: '18:00' } : {}),
                        })
                      }
                      className="rounded-md border px-3 py-1 text-sm aria-pressed:bg-brand aria-pressed:text-primary-foreground disabled:opacity-60"
                    >
                      {value ? t('hoursCard.open') : t('hoursCard.closed')}
                    </button>
                  ))}
                </div>
                {d.is_open ? (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor={`opens_${d.weekday}`}
                          className="text-sm font-medium text-ink"
                        >
                          {t('hoursCard.start')}
                        </label>
                        <input
                          id={`opens_${d.weekday}`}
                          name={`opens_${d.weekday}`}
                          type="time"
                          value={d.opens}
                          disabled={!canEdit}
                          aria-invalid={errStart ? true : undefined}
                          onChange={(e) => patch(d.weekday, { opens: e.target.value })}
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`closes_${d.weekday}`}
                          className="text-sm font-medium text-ink"
                        >
                          {t('hoursCard.end')}
                        </label>
                        <input
                          id={`closes_${d.weekday}`}
                          name={`closes_${d.weekday}`}
                          type="time"
                          value={d.closes}
                          disabled={!canEdit}
                          aria-invalid={errEnd ? true : undefined}
                          onChange={(e) => patch(d.weekday, { closes: e.target.value })}
                          className={inputClass}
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
                          <button
                            key={`${a}-${b}`}
                            type="button"
                            onClick={() => patch(d.weekday, { opens: a, closes: b })}
                            className="rounded-full border px-2 py-0.5 text-xs hover:bg-accent"
                          >
                            {a}–{b}
                          </button>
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
          <p role="alert" className="text-sm text-destructive">
            {t.has(`errors.${state.error}` as never)
              ? t(`errors.${state.error}` as never)
              : t('errors.generic')}
          </p>
        ) : null}
        {state.ok ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t('hoursCard.saved')}
          </p>
        ) : null}
        {canEdit ? (
          <div>
            <button
              type="submit"
              disabled={pending}
              className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
            >
              {pending ? t('hoursCard.saving') : t('hoursCard.save')}
            </button>
          </div>
        ) : null}
      </form>
    </section>
  )
}
