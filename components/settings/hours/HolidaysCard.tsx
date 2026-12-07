'use client'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useActionState, useRef, useState, useTransition } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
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

const row = 'flex items-center gap-3 border-t py-2.5'
const sectionTitle = 'text-sm font-bold text-ink'

/** Cartão "Feriados": a lista do ano, nacionais removíveis e restauráveis, sugeridos e novo. */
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
  const clinic = useRenderedClinic()
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const [confirming, setConfirming] = useState<HolidayItem | null>(null)
  // Devolver um nacional ou ligar um sugerido também pede confirmação (1.26b).
  const [turningOn, setTurningOn] = useState<
    (HolidayCandidate & { kind: 'holidayRestore' | 'holidayEnable' }) | null
  >(null)
  const tc = useTranslations('confirmations')

  const run = (action: () => Promise<HoursFormState>) =>
    start(async () => {
      const result = await action()
      setError(result.ok ? null : result.error)
    })

  const [addState, addAction, adding] = useActionState<HoursFormState, FormData>(
    async (prev, form) => {
      const result = await addCustomHoliday(clinic, prev, form)
      if (result.ok) formRef.current?.reset()
      return result
    },
    INITIAL_HOURS_STATE,
  )

  /** "1 jan": dia e as três primeiras letras do mês no idioma da clínica. */
  const shortDate = (date: string) =>
    `${Number(date.slice(8, 10))} ${(monthNames[Number(date.slice(5, 7)) - 1] ?? '').slice(0, 3)}`
  const message = (code: string | null) =>
    code
      ? t.has(`errors.${code}` as never)
        ? t(`errors.${code}` as never)
        : t('errors.generic')
      : null
  const fieldError = (name: string) =>
    addState.fieldErrors[name] ? (
      <p role="alert" className="text-xs text-destructive">
        {message(addState.fieldErrors[name])}
      </p>
    ) : null

  return (
    <Card
      data-testid="card-holidays"
      role="region"
      aria-labelledby="holidays-title"
      className="min-w-0"
    >
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="holidays-title" className="text-[1.1em] font-semibold">
            {t('holidays.title')}
          </h2>
          <nav aria-label={t('holidays.year')} className="flex items-center gap-2">
            <Button asChild variant="outline" size="icon">
              <a href={`?ano=${year - 1}`} aria-label={t('holidays.previousYear')}>
                <ChevronLeft aria-hidden="true" />
              </a>
            </Button>
            <span data-testid="holidays-year" className="font-bold text-ink">
              {year}
            </span>
            <Button asChild variant="outline" size="icon">
              <a href={`?ano=${year + 1}`} aria-label={t('holidays.nextYear')}>
                <ChevronRight aria-hidden="true" />
              </a>
            </Button>
          </nav>
        </div>
        <p className="text-xs text-muted-foreground">{t('holidays.subtitle')}</p>

        {error ? <Alert variant="danger">{message(error)}</Alert> : null}
        {turningOn ? (
          <ConfirmDialog
            testId="holiday-on-confirm"
            title={tc(`${turningOn.kind}.title`)}
            description={tc(`${turningOn.kind}.text`, { name: turningOn.label })}
            confirmLabel={tc(`${turningOn.kind}.yes`)}
            pending={pending}
            onClose={() => setTurningOn(null)}
            onConfirm={() => {
              const h = turningOn
              setTurningOn(null)
              run(() =>
                h.kind === 'holidayRestore'
                  ? setNationalHolidayOff(clinic, h.key, false)
                  : setSuggestedHolidayOn(clinic, h.key, true),
              )
            }}
          />
        ) : null}
        {confirming ? (
          <ConfirmDialog
            testId="holiday-confirm"
            title={tc(confirming.kind === 'custom' ? 'holidayDelete.title' : 'holidayRemove.title')}
            description={tc(
              confirming.kind === 'custom' ? 'holidayDelete.text' : 'holidayRemove.text',
              { name: confirming.label },
            )}
            confirmLabel={tc(
              confirming.kind === 'custom' ? 'holidayDelete.yes' : 'holidayRemove.yes',
            )}
            pending={pending}
            onClose={() => setConfirming(null)}
            onConfirm={() => {
              const h = confirming
              setConfirming(null)
              run(() =>
                h.kind === 'custom'
                  ? deleteCustomHoliday(clinic, h.id ?? '')
                  : h.kind === 'national'
                    ? setNationalHolidayOff(clinic, h.key ?? '', true)
                    : setSuggestedHolidayOn(clinic, h.key ?? '', false),
              )
            }}
          />
        ) : null}

        {items.length === 0 ? (
          <p className="border-t pt-3 text-muted-foreground">{t('holidays.empty')}</p>
        ) : (
          <ul className="flex flex-col">
            {items.map((h) => (
              <li
                key={`${h.kind}-${h.date}-${h.key ?? h.id}`}
                data-testid={`holiday-${h.date}`}
                className={row}
              >
                <span className="w-14 flex-none font-bold text-ink">{shortDate(h.date)}</span>
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="min-w-0 flex-1 basis-28 break-words text-ink">{h.label}</span>
                  <Badge variant="neutral">{t(`holidays.kind.${h.kind}`)}</Badge>
                </span>
                {canDelete ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => setConfirming(h)}
                  >
                    {h.kind === 'custom' ? t('holidays.delete') : t('holidays.remove')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {removed.length > 0 ? (
          <div data-testid="holidays-removed" className="flex flex-col">
            <h3 className={`${sectionTitle} pb-2`}>{t('holidays.removedTitle')}</h3>
            <ul className="flex flex-col">
              {removed.map((h) => (
                <li key={h.key} className={row}>
                  <span className="w-14 flex-none text-muted-foreground">{shortDate(h.date)}</span>
                  <span className="min-w-0 flex-1 break-words text-muted-foreground">
                    {h.label}
                  </span>
                  {canCreate ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={pending}
                      onClick={() => setTurningOn({ ...h, kind: 'holidayRestore' })}
                    >
                      {t('holidays.restore')}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {suggestions.length > 0 ? (
          <div data-testid="holidays-suggested" className="flex flex-col gap-2 border-t pt-3">
            <h3 className={sectionTitle}>{t('holidays.suggestedTitle')}</h3>
            <ul className="flex flex-wrap gap-2">
              {suggestions.map((h) => (
                <li key={h.key} className="min-w-0">
                  {canCreate ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pending}
                      aria-label={`${t('holidays.add')}: ${h.label}`}
                      className="h-auto min-h-10 max-w-full py-1.5 text-left whitespace-normal max-desk:h-auto max-desk:min-h-11"
                      onClick={() => setTurningOn({ ...h, kind: 'holidayEnable' })}
                    >
                      <Plus aria-hidden="true" />
                      <span>
                        {h.label}{' '}
                        <span className="font-normal text-muted-foreground">
                          · {shortDate(h.date)}
                        </span>
                      </span>
                    </Button>
                  ) : (
                    <Badge variant="neutral">
                      {h.label} · {shortDate(h.date)}
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {canCreate ? (
          <form
            ref={formRef}
            action={addAction}
            onSubmit={keepValues(addAction)}
            className="flex flex-col gap-3 border-t pt-3"
            data-testid="new-holiday"
          >
            <h3 className={sectionTitle}>{t('holidays.newTitle')}</h3>
            <div className="grid grid-cols-1 items-start gap-3 tab:grid-cols-[1fr_5rem_9rem]">
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="holiday-name">{t('holidays.name')}</Label>
                <Input
                  id="holiday-name"
                  name="name"
                  maxLength={60}
                  aria-invalid={addState.fieldErrors.name ? true : undefined}
                />
                {fieldError('name')}
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="holiday-day">{t('holidays.day')}</Label>
                <Input
                  id="holiday-day"
                  name="day"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={31}
                  aria-invalid={addState.fieldErrors.day ? true : undefined}
                />
                {fieldError('day')}
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="holiday-month">{t('holidays.month')}</Label>
                <NativeSelect id="holiday-month" name="month" defaultValue="">
                  <NativeSelectOption value="" disabled />
                  {monthNames.map((name, index) => (
                    <NativeSelectOption key={name} value={index + 1}>
                      {name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                {fieldError('month')}
              </div>
            </div>
            {addState.error && Object.keys(addState.fieldErrors).length === 0 ? (
              <Alert variant="danger">{message(addState.error)}</Alert>
            ) : null}
            <div>
              <Button type="submit" variant="outline" disabled={adding}>
                <Plus aria-hidden="true" />
                {adding ? t('holidays.creating') : t('holidays.create')}
              </Button>
            </div>
          </form>
        ) : null}
      </CardContent>
    </Card>
  )
}
