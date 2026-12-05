'use client'
// Arrastar e soltar na grade (mouse e toque). O teclado tem caminho próprio (lib/agenda/keyboard),
// por isso aqui não há sensor de teclado nem os atributos de acessibilidade da biblioteca.
import {
  DndContext,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { useId } from 'react'

export type Dropped = { cardId: string; columnKey: string; deltaY: number }

export function DndLayer({
  onDrop,
  children,
}: {
  onDrop: (dropped: Dropped) => void
  children: React.ReactNode
}) {
  const id = useId()
  const sensors = useSensors(
    // Alguns pixels de folga: um clique continua abrindo o painel.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // No toque é preciso segurar, para a página continuar rolando.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  )
  const end = ({ active, over, delta }: DragEndEvent) => {
    if (over) onDrop({ cardId: String(active.id), columnKey: String(over.id), deltaY: delta.y })
  }
  return (
    <DndContext id={id} sensors={sensors} collisionDetection={pointerWithin} onDragEnd={end}>
      {children}
    </DndContext>
  )
}

/** O que o cartão precisa para ser arrastado. */
export function useDragCard(id: string, enabled: boolean) {
  const { setNodeRef, listeners, transform, isDragging } = useDraggable({ id, disabled: !enabled })
  return {
    setNode: setNodeRef,
    handlers: enabled ? listeners : undefined,
    dragging: isDragging,
    style: transform
      ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`, zIndex: 10 }
      : undefined,
  }
}

/** Coluna que recebe cartões. `dragging`: há um cartão no ar, a coluna não pode cortá-lo. */
export function useDropColumn(key: string, enabled: boolean) {
  const { setNodeRef, isOver, active } = useDroppable({ id: key, disabled: !enabled })
  return { setNode: setNodeRef, over: enabled && isOver, dragging: active !== null }
}
