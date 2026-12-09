'use client'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import {
  coversBlock,
  droppedStart,
  type GridBlock,
  dropOutcome,
  type DropRefusal,
} from '@/lib/agenda/grid-move'
import { hoverTone, PX_PER_MIN, SLOT, slotMinuteAt, slotWarning } from '@/lib/agenda/grid-hover'
import {
  agendaKeyReducer,
  cardAt,
  initialKeyState,
  type AgendaKey,
  type KeyGrid,
  type KeyState,
} from '@/lib/agenda/keyboard'
import { entrySpan, groupAppointments } from '@/lib/agenda/groups'
import { capOverlaps, layoutDay } from '@/lib/agenda/layout'
import type { AgendaAppointment } from '@/lib/agenda/read'
import { agendaHref, clockTime, type Professional } from '@/lib/agenda/view'
import { cn } from '@/lib/utils'
import { AppointmentCard } from './appointment-card'
import { DndLayer, useDropColumn, type Dropped } from './dnd-layer'
import { GroupCard } from './group-card'
import { useNowIso } from './use-now'

/** O que sobra à direita de um cartão que tapa um bloqueio, em pixels. */
const BLOCK_STRIP = 24

export type Bounds = { startMin: number; endMin: number }

export type GridColumn = {
  key: string
  title: string
  subtitle: string
  /** Aviso do dia (feriado). */
  warning?: string | null
  items: AgendaAppointment[]
  /** Bloqueios do dia a desenhar nesta coluna. */
  blocks?: GridBlock[]
  /** Com este dia, corta o que passar de `capMax` lado a lado e o "+N" abre o Dia. */
  capDay?: string
  /** Quantos lado a lado antes do corte (3; menos em coluna muito estreita). */
  capMax?: number
  /** O que esta coluna já diz sobre um horário livre clicado nela. */
  slot?: { day: string; professionalId?: string; roomId?: string }
  /** Sem `slot`: por que a coluna recusa um cartão solto nela. */
  refusal?: DropRefusal
  /** Feriado do dia desta coluna: o quadro "+ Agendar" avisa em cinza. */
  holiday?: boolean
  /** Expediente do dia em minutos; nulo = dia sem horário de funcionamento. */
  open?: { startMin: number; endMin: number } | null
}

/** Horário livre clicado: o dia, a hora e, conforme a coluna, o profissional ou a sala. */
export type FreeSlot = NonNullable<GridColumn['slot']> & { time: string }

/** O que a grade faz além de abrir e agendar. */
export type GridActions = {
  /** Quem pode editar ou excluir bloqueios. */
  onBlock?: (id: string) => void
  /** Pode remarcar este atendimento. */
  canMove?: (appointment: AgendaAppointment) => boolean
  /** Soltou numa coluna que aceita horário. */
  onMove?: (id: string, slot: NonNullable<GridColumn['slot']>, startMin: number) => void
  /** Soltou numa coluna que não aceita: a tela avisa o motivo. */
  onRefused?: (refusal: DropRefusal) => void
  /** Aula em grupo (1.18): os serviços de turma juntam os alunos num cartão só. */
  group?: {
    serviceIds: ReadonlySet<string>
    /** Vagas da sala; nulo = sem limite. */
    capacityOf: (roomId: string | null) => number | null
    onOpen: (key: string) => void
  }
}

const NO_GROUPS: ReadonlySet<string> = new Set()

/** Os atendimentos da coluna, com cada turma já num item só. */
const entriesOf = (items: AgendaAppointment[], group: GridActions['group']) =>
  groupAppointments(items, group?.serviceIds ?? NO_GROUPS)

const HATCH =
  'repeating-linear-gradient(135deg, var(--sf2) 0 6px, color-mix(in srgb, var(--ln) 80%, transparent) 6px 8px)'

const KEYS: readonly string[] = [
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Enter',
  ' ',
  'Escape',
]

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

function Column({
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
  const pick =
    onSlot && slot
      ? (event: React.MouseEvent<HTMLUListElement>) => {
          if (event.target !== event.currentTarget) return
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
        pick && 'cursor-pointer',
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
  onBlock,
  canMove,
  onMove,
  onRefused,
  group,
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
} & GridActions) {
  const t = useTranslations('agenda.keyboard')
  // Um relógio só para a grade: os selos dos cartões não podem divergir entre eles.
  const nowIso = useNowIso()
  const grid: KeyGrid = {
    columns: Math.max(columns.length, 1),
    startMin: bounds.startMin,
    endMin: bounds.endMin,
    cards: columns.flatMap((c, col) =>
      entriesOf(c.items, group).map((entry) => ({ ...entrySpan(entry), col })),
    ),
  }
  const [stored, setKeys] = useState<KeyState>(() => initialKeyState(grid))
  const [focused, setFocused] = useState(false)
  // Trocou o período ou a visão: o horário em foco pode não existir mais.
  const keys =
    stored.cursor.col < grid.columns &&
    stored.cursor.min >= grid.startMin &&
    stored.cursor.min < grid.endMin
      ? stored
      : initialKeyState(grid)
  // Quem anda pelo teclado não pode perder o horário em foco para fora da tela.
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    root.current
      ?.querySelector('[data-testid="agenda-cursor"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [stored])
  const find = (id: string) => columns.flatMap((c) => c.items).find((a) => a.id === id)
  const groupOf = (key: string) =>
    columns
      .flatMap((c) => entriesOf(c.items, group))
      .find((entry) => entry.kind === 'group' && entry.key === key)
  const movable = (appointment: AgendaAppointment) => Boolean(onMove && canMove?.(appointment))
  const movableId = (id: string) => {
    const found = find(id)
    return Boolean(found && movable(found))
  }
  const land = (id: string, column: GridColumn | undefined, startMin: number) => {
    const card = find(id)
    if (!card || !onMove) return
    const outcome = dropOutcome(column, card, startMin)
    if (!outcome) return
    if ('slot' in outcome) onMove(id, outcome.slot, startMin)
    else onRefused?.(outcome.refusal)
  }
  const dropped = ({ cardId, columnKey, deltaY }: Dropped) => {
    const card = find(cardId)
    if (!card) return
    land(
      card.id,
      columns.find((c) => c.key === columnKey),
      droppedStart(card.startMin, deltaY, PX_PER_MIN, card.durationMin, bounds),
    )
  }

  const press = (key: AgendaKey) => {
    const card = cardAt(grid, keys.cursor.col, keys.cursor.min)
    if (key === ' ' && !keys.moving && card && !movableId(card.id)) return
    const next = agendaKeyReducer(keys, key, grid)
    setKeys(next)
    const action = next.action
    if (!action) return
    if (action.type === 'open') (groupOf(action.id) ? group?.onOpen : onOpen)?.(action.id)
    else if (action.type === 'schedule') {
      const slot = columns[action.col]?.slot
      if (slot) onSlot?.({ ...slot, time: clockTime(action.min) })
    } else {
      land(action.id, columns[action.to.col], action.to.startMin)
    }
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!KEYS.includes(event.key)) return
    if (event.target === event.currentTarget) {
      event.preventDefault()
      press(event.key as AgendaKey)
      return
    }
    // Espaço com o foco num cartão: pega aquele atendimento para mover.
    if (event.key !== ' ') return
    const id = (event.target as HTMLElement).closest<HTMLElement>('[data-appointment-id]')?.dataset
      .appointmentId
    const card = grid.cards.find((c) => c.id === id)
    if (!card || !movableId(card.id)) return
    event.preventDefault()
    const line = Math.floor((card.startMin - grid.startMin) / SLOT) * SLOT + grid.startMin
    setKeys({
      cursor: { col: card.col, min: line },
      moving: {
        id: card.id,
        col: card.col,
        startMin: card.startMin,
        from: { col: card.col, startMin: card.startMin },
      },
      action: null,
    })
    event.currentTarget.focus()
  }

  const groupNames = (key: string) => {
    const entry = groupOf(key)
    return entry?.kind === 'group' ? entry.items.map((a) => a.patientShort).join(', ') : ''
  }
  const moving = keys.moving
  const movingCard = moving ? grid.cards.find((c) => c.id === moving.id) : undefined
  const cursorIn = (col: number) => {
    if (!focused) return null
    if (moving && movingCard) {
      return moving.col === col
        ? {
            startMin: moving.startMin,
            endMin: moving.startMin + movingCard.endMin - movingCard.startMin,
            moving: true,
          }
        : null
    }
    return keys.cursor.col === col
      ? { startMin: keys.cursor.min, endMin: keys.cursor.min + SLOT, moving: false }
      : null
  }
  const announce = () => {
    const column = columns[moving ? moving.col : keys.cursor.col]
    if (!column) return ''
    const where = `${column.title}, ${column.subtitle}`
    if (moving) {
      return t('moving', {
        patient: find(moving.id)?.patient ?? '',
        time: clockTime(moving.startMin),
        column: where,
      })
    }
    const card = cardAt(grid, keys.cursor.col, keys.cursor.min)
    const time = clockTime(keys.cursor.min)
    return card
      ? t('busy', { time, column: where, patient: find(card.id)?.patient ?? groupNames(card.id) })
      : t('free', { time, column: where })
  }
  const hours: number[] = []
  for (let m = bounds.startMin; m < bounds.endMin; m += SLOT) {
    if (m % 60 === 0 || m === bounds.startMin) hours.push(m)
  }
  const n = columns.length

  return (
    <div
      ref={root}
      className="overflow-x-auto border-t focus-visible:outline-2 focus-visible:-outline-offset-2"
      data-testid="agenda-grid"
      role="application"
      aria-label={t('grid')}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onFocus={(event) => setFocused(event.target === event.currentTarget)}
      onBlur={(event) => {
        if (event.target !== event.currentTarget) return
        setFocused(false)
        // Saiu da grade com a peça na mão: volta ao lugar.
        if (moving) setKeys({ ...keys, moving: null, action: null })
      }}
    >
      <p className="sr-only" aria-live="polite" data-testid="agenda-keyboard-status">
        {focused ? announce() : ''}
      </p>
      <DndLayer onDrop={dropped}>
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
              <span
                className="block truncate text-[0.86em] text-muted-foreground"
                title={c.subtitle}
              >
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
          {columns.map((c, index) => (
            <Column
              key={c.key}
              onBlock={onBlock}
              cursor={cursorIn(index)}
              column={c}
              bounds={bounds}
              professionals={professionals}
              onSlot={onSlot}
              onOpen={onOpen}
              movable={movable}
              nowIso={nowIso}
              group={group}
            />
          ))}
        </div>
      </DndLayer>
    </div>
  )
}
