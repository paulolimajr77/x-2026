// Posição dos cartões numa coluna da grade. Módulo puro. Tempos em minutos desde a meia-noite;
// o intervalo é [startMin, endMin): quem só encosta não se sobrepõe.

export type LayoutItem = { id: string; startMin: number; endMin: number }

/** col começa em 0; cols = em quantas partes o grupo de sobreposição divide a largura. */
export type Placement = { col: number; cols: number }

export type Overflow = { startMin: number; endMin: number; ids: string[] }

const byStart = (a: LayoutItem, b: LayoutItem) =>
  a.startMin - b.startMin || b.endMin - a.endMin || a.id.localeCompare(b.id)

/** Grupos de itens ligados por sobreposição (direta ou em cadeia), cada um em ordem de início. */
function clusters(items: LayoutItem[]): LayoutItem[][] {
  const groups: LayoutItem[][] = []
  let end = -Infinity
  for (const item of [...items].sort(byStart)) {
    if (item.startMin >= end) groups.push([])
    groups[groups.length - 1].push(item)
    end = Math.max(end, item.endMin)
  }
  return groups
}

/** Sobrepostos lado a lado: cada item vai para a primeira coluna livre do seu grupo. */
export function layoutDay(items: LayoutItem[]): Record<string, Placement> {
  const out: Record<string, Placement> = {}
  for (const group of clusters(items)) {
    const columnEnds: number[] = []
    const placed = group.map((item) => {
      const free = columnEnds.findIndex((end) => end <= item.startMin)
      const col = free === -1 ? columnEnds.length : free
      columnEnds[col] = item.endMin
      return { id: item.id, col }
    })
    for (const { id, col } of placed) out[id] = { col, cols: columnEnds.length }
  }
  return out
}

/**
 * Corte da visão de semana: até `max` lado a lado. Num grupo mais largo que isso ficam as
 * primeiras max - 1 colunas, e a última vira o "+N" (um por trecho de tempo com escondidos).
 * Quem desenha usa min(cols, max) como largura; o "+N" ocupa a coluna max - 1.
 */
export function capOverlaps(
  items: LayoutItem[],
  layout: Record<string, Placement>,
  max = 3,
): { shown: string[]; overflow: Overflow[] } {
  const hidden = items.filter((i) => layout[i.id].cols > max && layout[i.id].col >= max - 1)
  const hiddenIds = new Set(hidden.map((i) => i.id))
  return {
    shown: items.filter((i) => !hiddenIds.has(i.id)).map((i) => i.id),
    overflow: clusters(hidden).map((group) => ({
      startMin: group[0].startMin,
      endMin: Math.max(...group.map((i) => i.endMin)),
      ids: group.map((i) => i.id),
    })),
  }
}
