'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useRef, useState, useTransition } from 'react'
import {
  addCustomHoliday,
  deleteCustomHoliday,
  setNationalHolidayOff,
  setSuggestedHolidayOn,
} from '@/lib/clinic/hours-actions'
import { INITIAL_HOURS_STATE, type HoursFormState } from '@/lib/clinic/hours'

export type HolidayItem = {
  date: string
  kind: 'national' | 'suggested' | 'custom'
  /** Nome já traduzido (feriado do país) ou o nome escrito pela clínica. */
  label: string
  /** Chave do feriado do país (nacional e sugerido). */
  key?: string
  /** Id da linha (só feriado próprio). */
  id?: string
}
export type HolidayCandidate = { key: string; date: string; label: string }

type Props = {
  year: number
  items: HolidayItem[]
  removed: HolidayCandidate[]
  suggestions: HolidayCandidate[]
  monthNames: string[]
  canCreate: boolean
  canDelete: boolean
}

const inputClass = 'mt-1 w-full rounded-md border bg-card px-3 py-2 text-sm text-ink'
const smallButton = 'rounded-md border px-2 py-1 text-xs hover:bg-accent disabled:opacity-50'
const dayOf = (date: string) => String(Number(date.slice(8, 10)))

/** Cartão "Feriados": por mês, nacionais removíveis e restauráveis, sugeridos e "Novo feriado". */
export function HolidaysCard({
  year,
  items,
  removed,
  suggestions,
  monthNames,
  canCreate,
  canDelete,
}: Props) {
  const t = useTranslations('hours')
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const formRef = useRef<HTMLFormElement>(null)

  const run = (action: () => Promise<HoursFormState>) =>
    start(async () => {
      const result = await action()
      setError(result.ok ? null : result.error)
    })

  const [addState, addAction, adding] = useActionState<HoursFormState, FormData>(
    async (prev, form) => {
      const result = await addCustomHoliday(prev, form)
      if (result.ok) formRef.current?.reset()
      return result
    },
    INITIAL_HOURS_STATE,
  )

  const byMonth = monthNames
    .map((name, index) => ({
      name,
      list: items.filter((h) => Number(h.date.slice(5, 7)) === index + 1),
    }))
    .filter((m) => m.list.length > 0)
  const message = (code: string | null) =>
    code
      ? t.has(`errors.${code}` as never)
        ? t(`errors.${code}` as never)
        : t('errors.generic')
      : null

  return (
    <section data-testid="card-holidays" className="rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-ink">{t('holidays.title')}</h3>
        <nav aria-label={t('holidays.year')} className="flex items-center gap-2 text-sm">
          <a
            href={`?ano=${year - 1}`}
            aria-label={t('holidays.previousYear')}
            className="rounded-md border px-2 py-1"
          >
            ‹
          </a>
          <span data-testid="holidays-year" className="font-medium text-ink">
            {year}
          </span>
          <a
            href={`?ano=${year + 1}`}
            aria-label={t('holidays.nextYear')}
            className="rounded-md border px-2 py-1"
          >
            ›
          </a>
        </nav>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{t('holidays.subtitle')}</p>

      {error ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {message(error)}
        </p>
      ) : null}

      {byMonth.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{t('holidays.empty')}</p>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          {byMonth.map((m) => (
            <div key={m.name}>
              <h4 className="text-xs font-semibold uppercase text-muted-foreground">{m.name}</h4>
              <ul className="mt-1 flex flex-col gap-1">
                {m.list.map((h) => (
                  <li
                    key={`${h.kind}-${h.date}-${h.key ?? h.id}`}
                    data-testid={`holiday-${h.date}`}
                    className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-sm"
                  >
                    <span className="min-w-0">
                      <span className="inline-block w-6 font-medium text-ink">{dayOf(h.date)}</span>
                      <span className="text-ink">{h.label}</span>
                      <span className="ml-2 rounded-full bg-secondary px-2 py-0.5 text-xs text-muted-foreground">
                        {t(`holidays.kind.${h.kind}`)}
                      </span>
                    </span>
                    {canDelete ? (
                      <button
                        type="button"
                        disabled={pending}
                        className={smallButton}
                        onClick={() =>
                          run(() =>
                            h.kind === 'custom'
                              ? deleteCustomHoliday(h.id ?? '')
                              : h.kind === 'national'
                                ? setNationalHolidayOff(h.key ?? '', true)
                                : setSuggestedHolidayOn(h.key ?? '', false),
                          )
                        }
                      >
                        {h.kind === 'custom' ? t('holidays.delete') : t('holidays.remove')}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {removed.length > 0 ? (
        <div className="mt-4" data-testid="holidays-removed">
          <h4 className="text-sm font-medium text-ink">{t('holidays.removedTitle')}</h4>
          <ul className="mt-1 flex flex-col gap-1">
            {removed.map((h) => (
              <li
                key={h.key}
                className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-sm"
              >
                <span className="text-muted-foreground">
                  {dayOf(h.date)}/{h.date.slice(5, 7)} · {h.label}
                </span>
                {canCreate ? (
                  <button
                    type="button"
                    disabled={pending}
                    className={smallButton}
                    onClick={() => run(() => setNationalHolidayOff(h.key, false))}
                  >
                    {t('holidays.restore')}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {suggestions.length > 0 ? (
        <div className="mt-4" data-testid="holidays-suggested">
          <h4 className="text-sm font-medium text-ink">{t('holidays.suggestedTitle')}</h4>
          <ul className="mt-1 flex flex-col gap-1">
            {suggestions.map((h) => (
              <li
                key={h.key}
                className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-sm"
              >
                <span className="text-muted-foreground">
                  {dayOf(h.date)}/{h.date.slice(5, 7)} · {h.label}
                </span>
                {canCreate ? (
                  <button
                    type="button"
                    disabled={pending}
                    aria-label={`${t('holidays.add')}: ${h.label}`}
                    className={smallButton}
                    onClick={() => run(() => setSuggestedHolidayOn(h.key, true))}
                  >
                    + {t('holidays.add')}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {canCreate ? (
        <form
          ref={formRef}
          action={addAction}
          className="mt-4 border-t pt-4"
          data-testid="new-holiday"
        >
          <h4 className="text-sm font-medium text-ink">{t('holidays.newTitle')}</h4>
          <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_5rem_9rem]">
            <div>
              <label htmlFor="holiday-name" className="text-sm font-medium text-ink">
                {t('holidays.name')}
              </label>
              <input
                id="holiday-name"
                name="name"
                maxLength={60}
                aria-invalid={addState.fieldErrors.name ? true : undefined}
                className={inputClass}
              />
              {addState.fieldErrors.name ? (
                <p role="alert" className="mt-1 text-xs text-destructive">
                  {message(addState.fieldErrors.name)}
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor="holiday-day" className="text-sm font-medium text-ink">
                {t('holidays.day')}
              </label>
              <input
                id="holiday-day"
                name="day"
                type="number"
                inputMode="numeric"
                min={1}
                max={31}
                aria-invalid={addState.fieldErrors.day ? true : undefined}
                className={inputClass}
              />
              {addState.fieldErrors.day ? (
                <p role="alert" className="mt-1 text-xs text-destructive">
                  {message(addState.fieldErrors.day)}
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor="holiday-month" className="text-sm font-medium text-ink">
                {t('holidays.month')}
              </label>
              <select id="holiday-month" name="month" defaultValue="" className={inputClass}>
                <option value="" disabled />
                {monthNames.map((name, index) => (
                  <option key={name} value={index + 1}>
                    {name}
                  </option>
                ))}
              </select>
              {addState.fieldErrors.month ? (
                <p role="alert" className="mt-1 text-xs text-destructive">
                  {message(addState.fieldErrors.month)}
                </p>
              ) : null}
            </div>
          </div>
          {addState.error && Object.keys(addState.fieldErrors).length === 0 ? (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {message(addState.error)}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={adding}
            className="mt-3 rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
          >
            {adding ? t('holidays.creating') : t('holidays.create')}
          </button>
        </form>
      ) : null}
    </section>
  )
}
