'use client'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { capOverlaps, layoutDay } from '@/lib/agenda/layout'
import type { AgendaAppointment } from '@/lib/agenda/read'
import { agendaHref, clockTime, type Professional } from '@/lib/agenda/view'
import { cn } from '@/lib/utils'
import { AppointmentCard } from './appointment-card'

/** Medidas do desenho: 64 px por hora, linhas de 30 em 30 minutos. */
const PX_PER_MIN = 64 / 60
const SLOT = 30

export type Bounds = { startMin: number; endMin: number }

export type GridColumn = {
  key: string
  title: string
  subtitle: string
  /** Aviso do dia (feriado). */
  warning?: string | null
  items: AgendaAppointment[]
  /** Com este dia, corta o que passar de `capMax` lado a lado e o "+N" abre o Dia. */
  capDay?: string
  /** Quantos lado a lado antes do corte (3; menos em coluna muito estreita). */
  capMax?: number
  /** O que esta coluna já diz sobre um horário livre clicado nela. */
  slot?: { day: string; professionalId?: string; roomId?: string }
}

/** Horário livre clicado: o dia, a hora e, conforme a coluna, o profissional ou a sala. */
export type FreeSlot = NonNullable<GridColumn['slot']> & { time: string }

/** Posição horizontal na coluna: sozinho tem 4 px de margem; lado a lado, 2 px. */
function across(col: number, cols: number): React.CSSProperties {
  if (cols === 1) return { left: 4, right: 4 }
  return { left: `calc(${(col * 100) / cols}% + 2px)`, width: `calc(${100 / cols}% - 4px)` }
}

function down(bounds: Bounds, startMin: number, endMin: number): React.CSSProperties {
  const top = (startMin - bounds.startMin) * PX_PER_MIN
  const height = (Math.min(endMin, bounds.endMin) - startMin) * PX_PER_MIN
  return { top: top + 1, height: Math.max(height - 3, 14) }
}

function Column({
  column,
  bounds,
  professionals,
  onSlot,
  onOpen,
}: {
  column: GridColumn
  bounds: Bounds
  professionals: ReadonlyMap<string, Professional>
  onSlot?: (slot: FreeSlot) => void
  onOpen: (id: string) => void
}) {
  const t = useTranslations('agenda')
  const items = column.items.map((a) => ({
    id: a.id,
    startMin: a.startMin,
    endMin: a.startMin + a.durationMin,
  }))
  const layout = layoutDay(items)
  const max = column.capMax ?? 3
  const cap = column.capDay
    ? capOverlaps(items, layout, max)
    : { shown: items.map((i) => i.id), overflow: [] }
  const shown = new Set(cap.shown)
  const maxCols = column.capDay ? max : Infinity
  const offset = (bounds.startMin % 60) * PX_PER_MIN

  const { slot } = column
  // Clique no fundo da coluna (não num cartão): o horário em passos de 30 minutos. Quem usa o
  // teclado agenda pelo botão "Agendar" do topo.
  const pick =
    onSlot && slot
      ? (event: React.MouseEvent<HTMLUListElement>) => {
          if (event.target !== event.currentTarget) return
          const offset = event.clientY - event.currentTarget.getBoundingClientRect().top
          const minutes = Math.floor((bounds.startMin + offset / PX_PER_MIN) / SLOT) * SLOT
          onSlot({ ...slot, time: clockTime(Math.max(0, minutes)) })
        }
      : undefined
  return (
    <ul
      onClick={pick}
      aria-label={`${column.title}, ${column.subtitle}`}
      data-testid="agenda-column"
      data-column={column.key}
      className={cn('relative min-w-0 overflow-hidden border-l', pick && 'cursor-pointer')}
      style={{
        height: (bounds.endMin - bounds.startMin) * PX_PER_MIN,
        backgroundImage:
          'linear-gradient(to bottom, transparent 31px, color-mix(in srgb, var(--ln) 45%, transparent) 31px, color-mix(in srgb, var(--ln) 45%, transparent) 32px, transparent 32px, transparent 63px, var(--ln) 63px)',
        backgroundSize: '100% 64px',
        backgroundPosition: `0 -${offset}px`,
      }}
    >
      {column.items
        .filter((a) => shown.has(a.id))
        .map((a) => {
          const { col, cols } = layout[a.id]
          const width = Math.min(cols, maxCols)
          return (
            <AppointmentCard
              key={a.id}
              appointment={a}
              professional={professionals.get(a.professionalId)!}
              narrow={width >= 3}
              onOpen={onOpen}
              style={{
                ...down(bounds, a.startMin, a.startMin + a.durationMin),
                ...across(col, width),
              }}
            />
          )
        })}
      {cap.overflow.map((o) => (
        <li
          key={o.ids[0]}
          // Na tela estreita a coluna é pequena: o "+N" cresce para a esquerda até o alvo de toque.
          className="absolute z-[1] max-desk:min-h-11 max-desk:min-w-11"
          style={{
            ...down(bounds, o.startMin, o.endMin),
            right: 2,
            width: `calc(100% / ${max} - 4px)`,
          }}
        >
          <Link
            href={agendaHref('day', column.capDay!)}
            data-testid="agenda-overflow"
            aria-label={t('moreLabel', { count: o.ids.length, time: clockTime(o.startMin) })}
            className="flex size-full min-h-[inherit] items-start justify-center rounded-lg border border-dashed border-brand bg-card pt-1.5 text-sm font-bold text-primary-ink hover:bg-primary-soft"
          >
            {t('more', { count: o.ids.length })}
          </Link>
        </li>
      ))}
    </ul>
  )
}

/**
 * Grade de horários com uma coluna por dia, profissional ou sala. Larga demais, rola dentro do
 * próprio cartão (a página não); a coluna das horas fica presa.
 */
export function TimeGrid({
  columns,
  bounds,
  professionals,
  widths,
  onSlot,
  onOpen,
}: {
  columns: GridColumn[]
  bounds: Bounds
  professionals: ReadonlyMap<string, Professional>
  /** Classe com a largura mínima de coluna (--col). */
  widths: string
  /** Quem pode agendar: clicar num horário livre abre o formulário. */
  onSlot?: (slot: FreeSlot) => void
  /** Clicar num atendimento abre o painel dele. */
  onOpen: (id: string) => void
}) {
  const hours: number[] = []
  for (let m = bounds.startMin; m < bounds.endMin; m += SLOT) {
    if (m % 60 === 0 || m === bounds.startMin) hours.push(m)
  }
  const n = columns.length

  return (
    <div className="overflow-x-auto border-t" data-testid="agenda-grid">
      <div
        className={cn('grid [--hours:52px] max-tab:[--hours:44px]', widths)}
        style={{
          gridTemplateColumns: `var(--hours) repeat(${n}, minmax(var(--col), 1fr))`,
          minWidth: `calc(var(--hours) + ${n} * var(--col))`,
        }}
      >
        <div className="sticky left-0 z-[2] border-b bg-muted" />
        {columns.map((c) => (
          <div
            key={c.key}
            data-testid="agenda-column-header"
            className="min-w-0 border-b border-l bg-muted px-1.5 py-2.5 text-center"
          >
            <strong className="block truncate" title={c.title}>
              {c.title}
            </strong>
            <span className="block truncate text-[0.86em] text-muted-foreground" title={c.subtitle}>
              {c.subtitle}
            </span>
            {c.warning ? (
              <span
                className="block truncate text-[0.86em] font-bold text-danger"
                title={c.warning}
              >
                {c.warning}
              </span>
            ) : null}
          </div>
        ))}
        <div
          aria-hidden="true"
          className="sticky left-0 z-[2] bg-card"
          style={{ height: (bounds.endMin - bounds.startMin) * PX_PER_MIN }}
        >
          {hours.map((m) => (
            <span
              key={m}
              className="absolute right-0 left-0 px-2 pt-0.5 text-[0.78em] text-muted-foreground"
              style={{ top: (m - bounds.startMin) * PX_PER_MIN }}
            >
              {clockTime(m)}
            </span>
          ))}
        </div>
        {columns.map((c) => (
          <Column
            key={c.key}
            column={c}
            bounds={bounds}
            professionals={professionals}
            onSlot={onSlot}
            onOpen={onOpen}
          />
        ))}
      </div>
    </div>
  )
}
