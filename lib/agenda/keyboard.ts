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

export type AgendaKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Enter' | ' ' | 'Escape'

export type KeyAction =
  | { type: 'schedule'; col: number; min: number }
  | { type: 'open'; id: string }
  | { type: 'move'; id: string; to: { col: number; startMin: number } }

export type KeyState = {
  /** Horário em foco: min é sempre um início de linha (startMin + k * 30, < endMin). */
  cursor: { col: number; min: number }
  moving: { id: string; col: number; startMin: number; from: { col: number; startMin: number } } | null
  /** O que a tela tem de fazer depois desta tecla; null = nada. */
  action: KeyAction | null
}

export function initialKeyState(grid: KeyGrid): KeyState {
  throw new Error('not_implemented')
}

export function cardAt(grid: KeyGrid, col: number, min: number): KeyCard | null {
  throw new Error('not_implemented')
}

export function agendaKeyReducer(state: KeyState, key: AgendaKey, grid: KeyGrid): KeyState {
  throw new Error('not_implemented')
}
