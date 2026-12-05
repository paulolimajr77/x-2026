// Teclado da grade da agenda (tarefa 1.17). Módulo puro: recebe o estado, a tecla e a grade e
// devolve o próximo estado; a tela só executa a `action` devolvida.

export const SLOT_MIN = 30

export type KeyCard = { id: string; col: number; startMin: number; endMin: number }

export type KeyGrid = {
  /** Número de colunas, >= 1. */
  columns: number
  /** Minutos desde a meia-noite. startMin múltiplo de 30; endMin > startMin, múltiplo de 30. */
  startMin: number
  endMin: number
  cards: KeyCard[]
}

export type AgendaKey =
  'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Enter' | ' ' | 'Escape'

export type KeyAction =
  | { type: 'schedule'; col: number; min: number }
  | { type: 'open'; id: string }
  | { type: 'move'; id: string; to: { col: number; startMin: number } }

type Moving = {
  id: string
  col: number
  startMin: number
  from: { col: number; startMin: number }
}

export type KeyState = {
  /** Horário em foco: min é sempre um início de linha (startMin + k * 30, < endMin). */
  cursor: { col: number; min: number }
  moving: Moving | null
  /** O que a tela tem de fazer depois desta tecla; null = nada. */
  action: KeyAction | null
}

const snapDown = (grid: KeyGrid, minutes: number) =>
  grid.startMin + Math.floor((minutes - grid.startMin) / SLOT_MIN) * SLOT_MIN

const snapUp = (grid: KeyGrid, minutes: number) =>
  grid.startMin + Math.ceil((minutes - grid.startMin) / SLOT_MIN) * SLOT_MIN

const at = (col: number, min: number): { col: number; min: number } => ({ col, min })

export function initialKeyState(grid: KeyGrid): KeyState {
  return { cursor: at(0, grid.startMin), moving: null, action: null }
}

/** O cartão da coluna que se sobrepõe à linha [min, min + 30); sobrepostos, o de menor início. */
export function cardAt(grid: KeyGrid, col: number, min: number): KeyCard | null {
  let found: KeyCard | null = null
  for (const card of grid.cards) {
    if (card.col !== col) continue
    if (!(card.startMin < min + SLOT_MIN && card.endMin > min)) continue
    if (
      found === null ||
      card.startMin < found.startMin ||
      (card.startMin === found.startMin && card.id < found.id)
    ) {
      found = card
    }
  }
  return found
}

/** Sem peça na mão: as setas andam (e pulam cartões), Enter abre/agenda, espaço pega. */
function stepFree(state: KeyState, key: AgendaKey, grid: KeyGrid): KeyState {
  const { col, min } = state.cursor
  const card = cardAt(grid, col, min)
  const still = (nextCol: number, nextMin: number): KeyState => ({
    cursor: at(nextCol, nextMin),
    moving: null,
    action: null,
  })

  switch (key) {
    case 'ArrowDown': {
      // Um cartão comprido é pulado de uma vez, para o fim dele arredondado para cima.
      const target = card ? snapUp(grid, card.endMin) : min + SLOT_MIN
      return still(col, target > grid.endMin - SLOT_MIN ? min : target)
    }
    case 'ArrowUp': {
      const target = card ? snapDown(grid, card.startMin) - SLOT_MIN : min - SLOT_MIN
      return still(col, target < grid.startMin ? min : target)
    }
    case 'ArrowRight':
      return still(col + 1 > grid.columns - 1 ? col : col + 1, min)
    case 'ArrowLeft':
      return still(col - 1 < 0 ? col : col - 1, min)
    case 'Enter':
      return {
        cursor: at(col, min),
        moving: null,
        action: card ? { type: 'open', id: card.id } : { type: 'schedule', col, min },
      }
    case ' ':
      return card
        ? {
            cursor: at(col, min),
            moving: {
              id: card.id,
              col: card.col,
              startMin: card.startMin,
              from: { col: card.col, startMin: card.startMin },
            },
            action: null,
          }
        : still(col, min)
    case 'Escape':
    default:
      return still(col, min)
  }
}

/** Com peça na mão: as setas movem a peça e o cursor acompanha; espaço/Enter soltam. */
function stepMoving(state: KeyState, moving: Moving, key: AgendaKey, grid: KeyGrid): KeyState {
  const card = grid.cards.find((candidate) => candidate.id === moving.id)
  // A grade foi recarregada e a peça sumiu: solta sem ação e o cursor fica onde está.
  if (!card) return { cursor: { ...state.cursor }, moving: null, action: null }

  const duration = card.endMin - card.startMin
  let col = moving.col
  let startMin = moving.startMin

  switch (key) {
    case 'ArrowDown':
      if (startMin + SLOT_MIN <= grid.endMin - duration) startMin += SLOT_MIN
      break
    case 'ArrowUp':
      if (startMin - SLOT_MIN >= grid.startMin) startMin -= SLOT_MIN
      break
    case 'ArrowRight':
      if (col + 1 <= grid.columns - 1) col += 1
      break
    case 'ArrowLeft':
      if (col - 1 >= 0) col -= 1
      break
    case 'Enter':
    case ' ': {
      const unchanged = col === moving.from.col && startMin === moving.from.startMin
      return {
        cursor: { ...state.cursor },
        moving: null,
        action: unchanged ? null : { type: 'move', id: moving.id, to: { col, startMin } },
      }
    }
    case 'Escape':
    default:
      return {
        cursor: at(moving.from.col, snapDown(grid, moving.from.startMin)),
        moving: null,
        action: null,
      }
  }

  return {
    cursor: at(col, snapDown(grid, startMin)),
    moving: { id: moving.id, col, startMin, from: { ...moving.from } },
    action: null,
  }
}

export function agendaKeyReducer(state: KeyState, key: AgendaKey, grid: KeyGrid): KeyState {
  return state.moving ? stepMoving(state, state.moving, key, grid) : stepFree(state, key, grid)
}
