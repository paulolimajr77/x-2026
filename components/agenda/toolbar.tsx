'use client'
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { AgendaView } from '@/lib/agenda/range'
import { agendaHref, shiftAnchor } from '@/lib/agenda/view'

const TIME_VIEWS = ['day', 'three_days', 'week', 'month'] as const

/** Faixa suave com uma opção escolhida. */
function Segmented({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  return (
    <ToggleGroup
      type="single"
      spacing={0.5}
      value={value}
      // Tocar na opção já escolhida não a desmarca.
      onValueChange={(next) => (next ? onChange(next) : undefined)}
      aria-label={label}
      className="max-w-full flex-wrap bg-muted p-[3px]"
    >
      {options.map((o) => (
        <ToggleGroupItem
          key={o.value}
          value={o.value}
          variant="segment"
          className="h-[34px] min-w-11 px-[13px] max-desk:h-11"
        >
          {o.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

/** Hoje, anterior e próximo, o título do período e as escolhas de agrupamento e visão. */
export function Toolbar({
  view,
  lastTimeView,
  anchor,
  today,
  title,
}: {
  view: AgendaView
  /** A visão de tempo para onde "Profissionais" volta. */
  lastTimeView: AgendaView
  anchor: string
  today: string
  title: string
}) {
  const t = useTranslations('agenda')
  const router = useRouter()
  const go = (next: AgendaView) => router.push(agendaHref(next, anchor), { scroll: false })

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-3.5 py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <Button asChild variant="outline">
          <Link href={agendaHref(view, today)} scroll={false}>
            {t('today')}
          </Link>
        </Button>
        {([-1, 1] as const).map((direction) => (
          <Button key={direction} asChild variant="outline" size="icon">
            <Link
              href={agendaHref(view, shiftAnchor(view, anchor, direction))}
              scroll={false}
              aria-label={t(direction < 0 ? 'previous' : 'next')}
            >
              {direction < 0 ? (
                <ChevronLeftIcon aria-hidden="true" />
              ) : (
                <ChevronRightIcon aria-hidden="true" />
              )}
            </Link>
          </Button>
        ))}
        <h2 className="text-[1.1em] font-semibold" data-testid="agenda-period" aria-live="polite">
          {title}
        </h2>
      </div>
      <div className="flex max-w-full flex-wrap items-center gap-2.5">
        <Segmented
          label={t('groupBy')}
          value={view === 'rooms' ? 'rooms' : 'professionals'}
          options={[
            { value: 'professionals', label: t('byProfessionals') },
            { value: 'rooms', label: t('byRooms') },
          ]}
          onChange={(next) => go(next === 'rooms' ? 'rooms' : lastTimeView)}
        />
        <Segmented
          label={t('viewLabel')}
          value={view === 'rooms' ? '' : view}
          options={TIME_VIEWS.map((v) => ({ value: v, label: t(`views.${v}`) }))}
          onChange={(next) => go(next as AgendaView)}
        />
      </div>
    </div>
  )
}
