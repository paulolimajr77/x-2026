'use client'
// A lista da fila de retorno: os grupos por situação (agendados, com próximo contato, sem) e a
// linha de cada paciente.
import { MessageCircle } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { cn } from '@/lib/utils'
import { daysText, Dot, shortDate } from './return-board'
import type { ReturnRow } from './return-panel'
import { RowActions, type Actions } from './return-row-menu'

export function ReturnQueueList({
  groups,
  selectedId,
  menu,
  onMenuChange,
  actions,
}: {
  groups: { scheduled: ReturnRow[]; withNext: ReturnRow[]; noNext: ReturnRow[] }
  selectedId: string | null
  menu: string | null
  onMenuChange: (id: string | null) => void
  actions: Actions
}) {
  const t = useTranslations('patients.return')
  const locale = useLocale()
  const contactText = (row: ReturnRow) =>
    row.contact.kind === 'none'
      ? t('contact.none')
      : row.contact.kind === 'today'
        ? t('contact.today')
        : t('contact.days', { days: row.contact.days })

  const rowItem = (row: ReturnRow) => {
    const isSelected = selectedId === row.id
    return (
      <li
        key={row.id}
        className={cn(
          'flex items-stretch border-b last:border-b-0',
          isSelected && 'bg-primary-soft',
        )}
        data-testid="return-row"
      >
        <button
          type="button"
          aria-label={t('openDetails', { name: row.name })}
          onClick={() => actions.onSelect(row)}
          className="flex min-h-11 min-w-0 flex-1 flex-col gap-1 px-3.5 py-3 text-left hover:bg-muted"
        >
          <span data-testid="return-row-name" className="font-bold break-words text-ink">
            {row.name}
          </span>
          <span className="text-xs text-muted-foreground">{daysText(t, row)}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="inline-flex min-h-6 items-center gap-1.5 rounded-full border px-2 font-semibold text-muted-foreground">
              <Dot bucket={row.bucket} />
              {t(`bucket.${row.bucket}` as never)}
            </span>
            {row.has_future_appointment ? (
              <span className="inline-flex min-h-6 items-center rounded-full bg-ok-soft px-2 font-semibold text-ok">
                {t('scheduledTag')}
              </span>
            ) : null}
            {row.endedPackageService && row.endedPackageLastOn ? (
              <span
                data-testid="return-ended-tag"
                className="inline-flex min-h-6 items-center rounded-full bg-warn-soft px-2 font-semibold text-warn"
              >
                {t('endedTag', {
                  service: row.endedPackageService,
                  date: shortDate(row.endedPackageLastOn, locale),
                })}
              </span>
            ) : null}
            {row.professionalName ? (
              <span className="text-muted-foreground">{row.professionalName}</span>
            ) : null}
          </span>
          <span className="text-xs text-muted-foreground">
            {contactText(row)}
            {row.nextContactOn
              ? ` · ${t('nextContact', { date: shortDate(row.nextContactOn, locale) })}`
              : ''}
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-1 pr-3">
          {row.whatsappHref ? (
            <a
              href={row.whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${t('panel.whatsapp')}: ${row.name}`}
              className="inline-flex size-11 items-center justify-center rounded-md text-ok hover:bg-muted"
            >
              <MessageCircle aria-hidden="true" className="size-5" />
            </a>
          ) : null}
          <RowActions
            row={row}
            open={menu === row.id}
            onOpenChange={(open) => onMenuChange(open ? row.id : null)}
            actions={actions}
          />
        </div>
      </li>
    )
  }

  const group = (key: 'scheduled' | 'withNext' | 'noNext', items: ReturnRow[]) =>
    items.length > 0 ? (
      <section
        key={key}
        aria-label={t(`groups.${key}` as never)}
        className="rounded-xl border bg-card"
        data-testid={`return-group-${key}`}
      >
        <header className="flex flex-wrap items-baseline gap-x-2 border-b px-3.5 py-3">
          <h2 className="font-heading text-sm font-semibold text-foreground">
            {t(`groups.${key}` as never)}
          </h2>
          <span className="text-xs font-semibold text-muted-foreground">{items.length}</span>
          <span className="w-full text-xs text-muted-foreground">
            {t(`groups.${key}Hint` as never)}
          </span>
        </header>
        <ul className="flex flex-col">{items.map(rowItem)}</ul>
      </section>
    ) : null

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {group('scheduled', groups.scheduled)}
      {group('withNext', groups.withNext)}
      {group('noNext', groups.noNext)}
    </div>
  )
}
