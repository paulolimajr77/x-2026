'use client'
import { ChevronRight, Trash2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { MAX_PERIODS_PER_DAY } from '@/lib/clinic/hours'

export type DayPeriod = { opens: string; closes: string }

// De 30 em 30 minutos; um valor vindo do horário da clínica (ex.: 08:15) entra na lista também.
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => {
  const h = String(Math.floor(i / 2)).padStart(2, '0')
  return `${h}:${i % 2 ? '30' : '00'}`
})
const optionsFor = (value: string) =>
  HALF_HOURS.includes(value) ? HALF_HOURS : [...HALF_HOURS, value].sort()

/** '08:00–12:00 · 17:00–20:00' (ou vazio). */
export const dayLabel = (periods: DayPeriod[]) =>
  periods.map((p) => `${p.opens}–${p.closes}`).join(' · ')

/** Um dia da semana do horário do profissional: cabeçalho que abre e fecha, e os períodos. */
export function ProfessionalDayCard({
  weekday,
  periods,
  open,
  canEdit,
  errors,
  onToggle,
  onChange,
  onAdd,
  onRemove,
}: {
  weekday: number
  periods: DayPeriod[]
  open: boolean
  canEdit: boolean
  /** Erros do servidor por campo (opens_{wd}_{i}, closes_{wd}_{i}, periods_{wd}) já traduzidos. */
  errors: Record<string, string>
  onToggle: () => void
  onChange: (index: number, change: Partial<DayPeriod>) => void
  onAdd: () => void
  onRemove: (index: number) => void
}) {
  const t = useTranslations('team.hours')
  const th = useTranslations('hours')
  const day = th(`days.${weekday}` as never)
  const dayError = errors[`periods_${weekday}`]
  return (
    <div data-testid={`prof-day-${weekday}`} className="rounded-box border bg-card">
      <button
        type="button"
        data-testid={`prof-day-head-${weekday}`}
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-box px-3.5 py-2.5 text-left"
      >
        <span className="min-w-0 flex-1 font-bold text-ink">{day}</span>
        <Badge variant={periods.length ? 'brand' : 'neutral'}>
          <span data-testid={`prof-day-label-${weekday}`}>
            {periods.length ? dayLabel(periods) : t('notAttend')}
          </span>
        </Badge>
        <ChevronRight
          aria-hidden="true"
          className={`size-4 flex-none transition-transform ${open ? 'rotate-90' : ''}`}
        />
      </button>
      {open ? (
        <div className="flex flex-col gap-3 border-t px-3.5 py-3.5">
          {periods.map((p, i) => {
            const err = errors[`closes_${weekday}_${i}`] ?? errors[`opens_${weekday}_${i}`]
            return (
              <div
                key={i}
                data-testid={`prof-period-${weekday}-${i}`}
                className="flex flex-col gap-1"
              >
                {canEdit ? (
                  <div className="flex items-center gap-2">
                    {(['opens', 'closes'] as const).map((field) => (
                      <NativeSelect
                        key={field}
                        className="min-w-0 flex-1"
                        data-testid={`prof-${field}-${weekday}-${i}`}
                        aria-label={`${t(field)} ${day} ${i + 1}`}
                        aria-invalid={err ? true : undefined}
                        value={p[field]}
                        onChange={(e) => onChange(i, { [field]: e.target.value })}
                      >
                        {optionsFor(p[field]).map((time) => (
                          <NativeSelectOption key={time} value={time}>
                            {time}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    ))}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      data-testid={`prof-remove-${weekday}-${i}`}
                      aria-label={t('remove', { number: i + 1, day })}
                      onClick={() => onRemove(i)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                ) : (
                  <span>
                    {p.opens}–{p.closes}
                  </span>
                )}
                {err ? (
                  <p role="alert" className="text-xs text-destructive">
                    {err}
                  </p>
                ) : null}
              </div>
            )
          })}
          {dayError ? (
            <p role="alert" className="text-xs text-destructive">
              {dayError}
            </p>
          ) : null}
          {canEdit && periods.length < MAX_PERIODS_PER_DAY ? (
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid={`prof-add-${weekday}`}
                onClick={onAdd}
              >
                {t('add')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
