'use client'
import { useTranslations } from 'next-intl'
import { useId } from 'react'
import { Alert } from '@/components/ui/alert'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AGENDA_COLORS, type AgendaColorKey } from '@/lib/agenda/colors'

/**
 * "Cor na agenda": as 12 cores, com um ponto nas que colegas já usam. Cor repetida avisa e
 * permite. O valor vai no formulário por um campo escondido (agendaColor); quem usa controla.
 */
export function AgendaColorPicker({
  value,
  onChange,
  usedByOthers,
  hideLabel = false,
  send = true,
  label,
  showHint = true,
  name = 'agendaColor',
}: {
  value: AgendaColorKey
  onChange: (color: AgendaColorKey) => void
  usedByOthers: readonly AgendaColorKey[]
  /** O cartão em volta já tem o título. */
  hideLabel?: boolean
  /** Falso = a cor não vai no formulário (quem salva não a mexe). */
  send?: boolean
  /** Troca o rótulo padrão. */
  label?: string
  showHint?: boolean
  /** Nome do campo escondido. */
  name?: string
}) {
  const t = useTranslations('agendaColors')
  const id = useId()
  const used = new Set(usedByOthers)

  return (
    <div className="flex flex-col gap-2">
      <span id={`${id}-label`} className={hideLabel ? 'sr-only' : 'text-sm font-medium'}>
        {label ?? t('label')}
      </span>
      {send ? <input type="hidden" name={name} value={value} /> : null}
      <ToggleGroup
        type="single"
        value={value}
        // Clicar na cor marcada não a desmarca.
        onValueChange={(next) => (next ? onChange(next as AgendaColorKey) : undefined)}
        aria-labelledby={`${id}-label`}
        aria-describedby={showHint ? `${id}-hint` : undefined}
        className="w-full flex-wrap justify-start gap-2.5 py-1"
      >
        {AGENDA_COLORS.map(({ key, hex }) => (
          <ToggleGroupItem
            key={key}
            value={key}
            data-testid={`color-${key}`}
            aria-label={used.has(key) ? t('usedByColleague', { color: t(key) }) : t(key)}
            title={t(key)}
            style={{ backgroundColor: hex }}
            className="relative size-9 min-w-9 rounded-[999px_999px_999px_4px] p-0 data-[state=on]:ring-2 data-[state=on]:ring-ink data-[state=on]:ring-offset-2 data-[state=on]:ring-offset-card max-desk:size-11 max-desk:min-w-11"
          >
            {used.has(key) ? (
              <span
                aria-hidden="true"
                data-testid={`color-used-${key}`}
                className="absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-card bg-ink"
              />
            ) : null}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {showHint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {t('hint')}
        </p>
      ) : null}
      {used.has(value) ? (
        <Alert variant="warn" role="status" data-testid="color-repeated">
          {t('repeated')}
        </Alert>
      ) : null}
    </div>
  )
}
