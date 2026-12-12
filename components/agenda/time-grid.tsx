'use client'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { droppedStart, type GridBlock, dropOutcome, type DropRefusal } from '@/lib/agenda/grid-move'
import { PX_PER_MIN, SLOT } from '@/lib/agenda/grid-hover'
import {
  agendaKeyReducer,
  cardAt,
  initialKeyState,
  type AgendaKey,
  type KeyGrid,
  type KeyState,
} from '@/lib/agenda/keyboard'
import { entrySpan } from '@/lib/agenda/groups'
import type { AgendaAppointment } from '@/lib/agenda/read'
import { clockTime, type Professional } from '@/lib/agenda/view'
import { cn } from '@/lib/utils'
import { Column, entriesOf } from './grid-column'
import { DndLayer, type Dropped } from './dnd-layer'
import { useNowIso } from './use-now'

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
  const ta = useTranslations('agenda')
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
      {grid.cards.some((card) => movableId(card.id)) ? (
        // Só em tela de toque: arrastar com o dedo exige segurar antes (senão a grade rola).
        <p
          className="hidden px-2 py-1 text-xs text-muted-foreground pointer-coarse:block"
          data-testid="agenda-touch-hint"
        >
          {ta('touchHint')}
        </p>
      ) : null}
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
