// Contas da grade da agenda para bloqueios, arrastar e teclado. Módulo puro.
import { clockTime } from './view'

const DAY_END = 24 * 60
const STEP = 30

/** Bloqueio em dia e minutos locais da clínica. */
export type BlockSpan = { startDay: string; startMin: number; endDay: string; endMin: number }

/** O pedaço do bloqueio que cai no dia, em minutos desde a meia-noite; null = nada. */
export function segmentOn(
  block: BlockSpan,
  day: string,
): { startMin: number; endMin: number } | null {
  if (day < block.startDay || day > block.endDay) return null
  const startMin = day === block.startDay ? block.startMin : 0
  const endMin = day === block.endDay ? block.endMin : DAY_END
  return endMin > startMin ? { startMin, endMin } : null
}

/** Onde cai um cartão arrastado `deltaY` pixels: passos de 30 minutos, sem sair da grade. */
export function droppedStart(
  startMin: number,
  deltaY: number,
  pxPerMin: number,
  durationMin: number,
  bounds: { startMin: number; endMin: number },
): number {
  const steps = Math.round(deltaY / pxPerMin / STEP)
  if (steps === 0) return startMin
  const latest = Math.max(bounds.startMin, bounds.endMin - durationMin)
  return Math.min(latest, Math.max(bounds.startMin, startMin + steps * STEP))
}

export type MoveTarget = {
  date: string
  time: string
  /** Nulo = não muda. */
  professionalId: string | null
  roomId: string | null
}

/** O que muda ao soltar o cartão numa coluna; null = ficou onde estava. */
export function moveTarget(
  card: { day: string; startMin: number; professionalId: string; roomId: string | null },
  slot: { day: string; professionalId?: string; roomId?: string },
  startMin: number,
): MoveTarget | null {
  const professionalId =
    slot.professionalId && slot.professionalId !== card.professionalId ? slot.professionalId : null
  const roomId = slot.roomId && slot.roomId !== card.roomId ? slot.roomId : null
  if (slot.day === card.day && startMin === card.startMin && !professionalId && !roomId) {
    return null
  }
  return { date: slot.day, time: clockTime(startMin), professionalId, roomId }
}

/** Por que uma coluna não recebe cartões; vira chave de agenda.schedule.errors. */
export type DropRefusal = 'roomArchived'

/**
 * O que fazer ao soltar um cartão numa coluna: o destino, o motivo da recusa ou nada. Soltar numa
 * sala arquivada nunca é ignorado em silêncio; largar o cartão onde ele já estava, sim.
 */
export function dropOutcome<S>(
  column: { key: string; slot?: S; refusal?: DropRefusal } | undefined,
  card: { roomId: string | null; startMin: number },
  startMin: number,
): { slot: S } | { refusal: DropRefusal } | null {
  if (!column) return null
  if (column.slot) return { slot: column.slot }
  if (!column.refusal) return null
  const stayed = card.roomId === column.key && card.startMin === startMin
  return stayed ? null : { refusal: column.refusal }
}

export type GridBlock = { id: string; professionalId: string; startMin: number; endMin: number }

/** Os bloqueios de um dia, só dos profissionais pedidos. */
export function blocksOn(
  blocks: (BlockSpan & { id: string; professionalId: string })[],
  day: string,
  professionals: ReadonlySet<string> | ReadonlyMap<string, unknown>,
): GridBlock[] {
  return blocks.flatMap((block) => {
    if (!professionals.has(block.professionalId)) return []
    const segment = segmentOn(block, day)
    return segment ? [{ id: block.id, professionalId: block.professionalId, ...segment }] : []
  })
}

/** O atendimento tapa um bloqueio do próprio profissional: a grade deixa uma faixa à vista. */
export function coversBlock(
  card: { professionalId: string; startMin: number; durationMin: number },
  blocks: readonly GridBlock[],
): boolean {
  return blocks.some(
    (b) =>
      b.professionalId === card.professionalId &&
      b.startMin < card.startMin + card.durationMin &&
      b.endMin > card.startMin,
  )
}
