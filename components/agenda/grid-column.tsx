'use client'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useRef, useState } from 'react'
import { coversBlock, type GridBlock } from '@/lib/agenda/grid-move'
import { hoverTone, PX_PER_MIN, SLOT, slotMinuteAt, slotWarning } from '@/lib/agenda/grid-hover'
import { entrySpan, groupAppointments } from '@/lib/agenda/groups'
import { capOverlaps, layoutDay } from '@/lib/agenda/layout'
import type { AgendaAppointment } from '@/lib/agenda/read'
import { agendaHref, clockTime, type Professional } from '@/lib/agenda/view'
import { cn } from '@/lib/utils'
import { AppointmentCard } from './appointment-card'
import { useDropColumn } from './dnd-layer'
import { GroupCard } from './group-card'
import type { Bounds, FreeSlot, GridActions, GridColumn } from './time-grid'

/** O que sobra à direita de um cartão que tapa um bloqueio, em pixels. */
const BLOCK_STRIP = 24

const NO_GROUPS: ReadonlySet<string> = new Set()

/** Os atendimentos da coluna, com cada turma já num item só. */
export const entriesOf = (items: AgendaAppointment[], group: GridActions['group']) =>
  groupAppointments(items, group?.serviceIds ?? NO_GROUPS)

const HATCH =
  'repeating-linear-gradient(135deg, var(--sf2) 0 6px, color-mix(in srgb, var(--ln) 80%, transparent) 6px 8px)'

/**
 * Bloqueio na grade, hachurado. Na coluna de um profissional o bloco inteiro abre a edição; na
 * coluna de vários, só o rótulo, para o horário dos outros continuar clicável.
 */
function BlockItem({
  block,
  name,
  bounds,
  whole,
  onBlock,
}: {
  block: GridBlock
  name: string
  bounds: Bounds
  whole: boolean
  onBlock?: (id: string) => void
}) {
  const t = useTranslations('agenda.blocks')
  const startMin = Math.max(block.startMin, bounds.startMin)
  if (Math.min(block.endMin, bounds.endMin) <= startMin) return null
  const label = t('cardLabel', {
    name,
    start: clockTime(block.startMin),
    end: clockTime(block.endMin),
  })
  const text = (
    <span className="block truncate rounded bg-card/90 px-1 text-[0.8em] font-bold">
      {t('blocked')} · {name}
    </span>
  )
  const button = 'flex cursor-pointer items-start text-left focus-visible:-outline-offset-2'
  return (
    <li
      data-testid="agenda-block"
      data-agenda-card=""
      title={label}
      className={cn(
        'absolute inset-x-0 overflow-hidden border-y border-dashed text-muted-foreground',
        // Sem quem editar, o clique passa para a coluna: bloqueio é só aviso e dá para agendar.
        (!whole || !onBlock) && 'pointer-events-none',
      )}
      style={{ ...down(bounds, startMin, block.endMin), backgroundImage: HATCH }}
    >
      {onBlock ? (
        <button
          type="button"
          aria-label={label}
          onClick={() => onBlock(block.id)}
          className={cn(button, 'p-1', whole ? 'size-full' : 'pointer-events-auto max-w-full')}
        >
          {text}
        </button>
      ) : (
        <span className="block p-1">{text}</span>
      )}
    </li>
  )
}

/**
 * Posição horizontal na coluna: sozinho tem 4 px de margem; lado a lado, 2 px. `strip` é a faixa
 * que o último da direita deixa livre para o bloqueio embaixo dele aparecer.
 */
function across(col: number, cols: number, strip: number): React.CSSProperties {
  if (cols === 1) return { left: 4, right: 4 + strip }
  const free = col === cols - 1 ? strip : 0
  return {
    left: `calc(${(col * 100) / cols}% + 2px)`,
    width: `calc(${100 / cols}% - ${4 + free}px)`,
  }
}

function down(bounds: Bounds, startMin: number, endMin: number): React.CSSProperties {
  const top = (startMin - bounds.startMin) * PX_PER_MIN
  const height = (Math.min(endMin, bounds.endMin) - startMin) * PX_PER_MIN
  return { top: top + 1, height: Math.max(height - 3, 14) }
}

export function Column({
  column,
  bounds,
  professionals,
  onSlot,
  onOpen,
  onBlock,
  cursor,
  movable,
  nowIso,
  group,
}: {
  column: GridColumn
  bounds: Bounds
  professionals: ReadonlyMap<string, Professional>
  onSlot?: (slot: FreeSlot) => void
  onOpen: (id: string) => void
  onBlock?: (id: string) => void
  /** O horário em foco pelo teclado (ou para onde a peça está indo). */
  cursor: { startMin: number; endMin: number; moving: boolean } | null
  movable: (appointment: AgendaAppointment) => boolean
  /** Nulo antes de o navegador saber a hora: os cartões ficam sem selo. */
  nowIso: string | null
  group: GridActions['group']
}) {
  const t = useTranslations('agenda')
  const entries = entriesOf(column.items, group)
  const items = entries.map(entrySpan)
  const layout = layoutDay(items)
  const max = column.capMax ?? 3
  const cap = column.capDay
    ? capOverlaps(items, layout, max)
    : { shown: items.map((i) => i.id), overflow: [] }
  const shown = new Set(cap.shown)
  const maxCols = column.capDay ? max : Infinity
  const offset = (bounds.startMin % 60) * PX_PER_MIN

  const { slot } = column
  const { setNode, over, dragging } = useDropColumn(column.key, Boolean(slot || column.refusal))
  // Clique no fundo da coluna (não num cartão): o horário em passos de 30 minutos. Quem usa o
  // teclado agenda pelo botão "Agendar" do topo.
  // O clique só vale se o botão desceu aqui, no fundo: o clique que sobra de fechar um painel ou
  // de soltar um cartão arrastado (o botão desceu noutro lugar) não escolhe horário.
  const pressedOnFree = useRef(false)
  const pick =
    onSlot && slot
      ? (event: React.MouseEvent<HTMLUListElement>) => {
          const pressed = pressedOnFree.current
          pressedOnFree.current = false
          // detail 0: clique sem ponteiro (tecnologia assistiva), que não tem "botão descendo".
          if (event.target !== event.currentTarget || (event.detail > 0 && !pressed)) return
          const offset = event.clientY - event.currentTarget.getBoundingClientRect().top
          onSlot({ ...slot, time: clockTime(slotMinuteAt(bounds, offset)) })
        }
      : undefined
  // O quadro "+ Agendar" só segue o mouse, e só fora de um cartão; no toque nada muda.
  const canPick = Boolean(onSlot && slot)
  const [hoverMin, setHoverMin] = useState<number | null>(null)
  const trackHover = (event: React.PointerEvent<HTMLUListElement>) => {
    if (event.pointerType !== 'mouse' || !canPick) {
      setHoverMin(null)
      return
    }
    if ((event.target as HTMLElement).closest('[data-agenda-card]')) {
      setHoverMin(null)
      return
    }
    const offset = event.clientY - event.currentTarget.getBoundingClientRect().top
    setHoverMin(slotMinuteAt(bounds, offset))
  }
  const hoverAt = canPick && !dragging ? hoverMin : null
  const warn = hoverAt === null ? null : slotWarning(column, hoverAt)
  return (
    <ul
      ref={setNode}
      onClick={pick}
      onPointerDown={(event) => {
        pressedOnFree.current = event.target === event.currentTarget
      }}
      onPointerCancel={() => {
        pressedOnFree.current = false
      }}
      onPointerMove={trackHover}
      onPointerLeave={() => setHoverMin(null)}
      // Clicar no fundo não leva o foco à grade: sem o quadro do teclado nem rolagem ao fechar.
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) event.preventDefault()
      }}
      aria-label={`${column.title}, ${column.subtitle}`}
      data-testid="agenda-column"
      data-column={column.key}
      className={cn(
        'relative min-w-0 border-l',
        !dragging && 'overflow-hidden',
        over && slot && 'bg-primary-soft/40',
        canPick && 'cursor-pointer',
      )}
      style={{
        height: (bounds.endMin - bounds.startMin) * PX_PER_MIN,
        backgroundImage:
          'linear-gradient(to bottom, transparent 31px, color-mix(in srgb, var(--ln) 45%, transparent) 31px, color-mix(in srgb, var(--ln) 45%, transparent) 32px, transparent 32px, transparent 63px, var(--ln) 63px)',
        backgroundSize: '100% 64px',
        backgroundPosition: `0 -${offset}px`,
      }}
    >
      {column.blocks?.map((b) => (
        <BlockItem
          key={b.id}
          block={b}
          name={professionals.get(b.professionalId)?.name ?? ''}
          bounds={bounds}
          whole={Boolean(slot?.professionalId)}
          onBlock={onBlock}
        />
      ))}
      {/* Antes dos cartões: um horário ocupado continua com o cartão por cima. */}
      {hoverAt !== null ? (
        <div
          aria-hidden="true"
          data-testid="agenda-hover-slot"
          data-warning={warn ?? undefined}
          className={cn(
            'pointer-events-none absolute inset-x-1 overflow-hidden rounded-lg border border-dashed px-1 pt-0.5 text-[0.8em] font-bold',
            hoverTone(warn),
          )}
          style={down(bounds, hoverAt, hoverAt + SLOT)}
        >
          {warn
            ? t('grid.hoverWarning', {
                time: clockTime(hoverAt),
                reason: t(warn === 'holiday' ? 'grid.holiday' : 'grid.outsideHours'),
              })
            : t('grid.hover', { time: clockTime(hoverAt) })}
        </div>
      ) : null}
      {entries.map((entry, index) => {
        const span = items[index]
        if (!shown.has(span.id)) return null
        const { col, cols } = layout[span.id]
        const width = Math.min(cols, maxCols)
        const first = entry.kind === 'group' ? entry.items[0] : entry.item
        const place = {
          ...down(bounds, span.startMin, span.endMin),
          ...across(
            col,
            width,
            coversBlock(
              {
                professionalId: first.professionalId,
                startMin: span.startMin,
                durationMin: span.endMin - span.startMin,
              },
              column.blocks ?? [],
            )
              ? BLOCK_STRIP
              : 0,
          ),
        }
        return entry.kind === 'group' ? (
          <GroupCard
            key={entry.key}
            groupKey={entry.key}
            items={entry.items}
            professional={professionals.get(first.professionalId)!}
            capacity={group?.capacityOf(first.roomId) ?? null}
            narrow={width >= 3}
            onOpen={(key) => group?.onOpen(key)}
            nowIso={nowIso}
            style={place}
          />
        ) : (
          <AppointmentCard
            key={first.id}
            appointment={entry.item}
            professional={professionals.get(first.professionalId)!}
            narrow={width >= 3}
            onOpen={onOpen}
            movable={movable(entry.item)}
            nowIso={nowIso}
            style={place}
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
            data-agenda-card=""
            className="flex size-full min-h-[inherit] items-start justify-center rounded-lg border border-dashed border-brand bg-card pt-1.5 text-sm font-bold text-primary-ink hover:bg-primary-soft"
          >
            {t('more', { count: o.ids.length })}
          </Link>
        </li>
      ))}
      {cursor ? (
        <li
          aria-hidden="true"
          data-testid="agenda-cursor"
          className={cn(
            'pointer-events-none absolute inset-x-0.5 z-[2] rounded-lg border-2 border-brand',
            cursor.moving && 'border-dashed bg-primary-soft/60',
          )}
          style={down(bounds, cursor.startMin, cursor.endMin)}
        />
      ) : null}
    </ul>
  )
}
