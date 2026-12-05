import { describe, expect, it } from 'vitest'
import {
  SLOT_MIN,
  agendaKeyReducer,
  cardAt,
  initialKeyState,
  type AgendaKey,
  type KeyGrid,
  type KeyState,
} from '@/lib/agenda/keyboard'

/** Grade de 3 colunas, 08:00–20:00. */
const base: KeyGrid = {
  columns: 3,
  startMin: 480,
  endMin: 1200,
  cards: [
    { id: 'a', col: 0, startMin: 540, endMin: 600 },
    { id: 'b', col: 1, startMin: 555, endMin: 585 },
    { id: 'c', col: 0, startMin: 660, endMin: 780 },
  ],
}

const stateAt = (col: number, min: number): KeyState => ({
  cursor: { col, min },
  moving: null,
  action: null,
})

const press = (state: KeyState, key: AgendaKey, grid: KeyGrid = base): KeyState =>
  agendaKeyReducer(state, key, grid)

/** Congela fundo (objetos e arrays) para provar que nada é mutado. */
function deepFreeze(value: unknown): void {
  if (typeof value !== 'object' || value === null) return
  for (const child of Object.values(value)) deepFreeze(child)
  Object.freeze(value)
}

const movingCard = (
  id: string,
  col: number,
  startMin: number,
  from: { col: number; startMin: number } = { col, startMin },
  cursor: { col: number; min: number } = { col, min: startMin },
): KeyState => ({
  cursor,
  moving: { id, col, startMin, from },
  action: null,
})

describe('cardAt', () => {
  it('acha o cartão que cobre a linha [min, min + 30)', () => {
    expect(cardAt(base, 0, 540)).toEqual({ id: 'a', col: 0, startMin: 540, endMin: 600 })
    expect(cardAt(base, 0, 570)).toEqual({ id: 'a', col: 0, startMin: 540, endMin: 600 })
    // 09:15 está dentro da linha 09:00.
    expect(cardAt(base, 1, 540)).toEqual({ id: 'b', col: 1, startMin: 555, endMin: 585 })
  })

  it('quem só encosta na linha não conta', () => {
    expect(cardAt(base, 0, 600)).toBeNull()
    expect(cardAt(base, 0, 510)).toBeNull()
    expect(cardAt(base, 2, 540)).toBeNull()
  })

  it('sobrepostos: menor startMin; no empate, menor id (comparação de string)', () => {
    const grid: KeyGrid = {
      columns: 1,
      startMin: 480,
      endMin: 1200,
      cards: [
        { id: 'z', col: 0, startMin: 540, endMin: 660 },
        { id: 'm', col: 0, startMin: 540, endMin: 600 },
        { id: 'b', col: 0, startMin: 540, endMin: 600 },
        { id: 'y', col: 0, startMin: 510, endMin: 540 },
      ],
    }
    expect(cardAt(grid, 0, 540)).toEqual({ id: 'b', col: 0, startMin: 540, endMin: 600 })
    expect(cardAt(grid, 0, 510)).toEqual({ id: 'y', col: 0, startMin: 510, endMin: 540 })
  })

  it('não muta a grade', () => {
    const grid: KeyGrid = { ...base, cards: base.cards.map((card) => ({ ...card })) }
    deepFreeze(grid)
    expect(() => cardAt(grid, 0, 540)).not.toThrow()
    expect(cardAt(grid, 0, 540)?.id).toBe('a')
  })
})

describe('initialKeyState', () => {
  it('canto superior esquerdo, sem mover e sem ação', () => {
    expect(initialKeyState(base)).toEqual({
      cursor: { col: 0, min: 480 },
      moving: null,
      action: null,
    })
    expect(SLOT_MIN).toBe(30)
  })
})

describe('reducer sem mover', () => {
  it('ArrowDown anda de 30 em 30 e não passa do fim', () => {
    expect(press(stateAt(0, 480), 'ArrowDown').cursor).toEqual({ col: 0, min: 510 })
    expect(press(stateAt(2, 1170), 'ArrowDown').cursor).toEqual({ col: 2, min: 1170 })
  })

  it('ArrowUp anda para cima e não passa do começo', () => {
    expect(press(stateAt(0, 510), 'ArrowUp').cursor).toEqual({ col: 0, min: 480 })
    expect(press(stateAt(0, 480), 'ArrowUp').cursor).toEqual({ col: 0, min: 480 })
  })

  it('ArrowRight e ArrowLeft trocam de coluna e param nas pontas', () => {
    expect(press(stateAt(0, 480), 'ArrowRight').cursor).toEqual({ col: 1, min: 480 })
    expect(press(stateAt(2, 480), 'ArrowRight').cursor).toEqual({ col: 2, min: 480 })
    expect(press(stateAt(1, 480), 'ArrowLeft').cursor).toEqual({ col: 0, min: 480 })
    expect(press(stateAt(0, 480), 'ArrowLeft').cursor).toEqual({ col: 0, min: 480 })
  })

  it('ArrowDown pula o cartão inteiro de uma vez', () => {
    expect(press(stateAt(0, 510), 'ArrowDown').cursor).toEqual({ col: 0, min: 540 })
    expect(press(stateAt(0, 540), 'ArrowDown').cursor).toEqual({ col: 0, min: 600 })
  })

  it('ArrowUp pula o cartão inteiro de uma vez', () => {
    expect(press(stateAt(0, 660), 'ArrowUp').cursor).toEqual({ col: 0, min: 630 })
    expect(press(stateAt(0, 690), 'ArrowUp').cursor).toEqual({ col: 0, min: 630 })
  })

  it('Enter num cartão abre; num horário livre manda agendar', () => {
    const open = press(stateAt(0, 540), 'Enter')
    expect(open.action).toEqual({ type: 'open', id: 'a' })
    expect(open.cursor).toEqual({ col: 0, min: 540 })

    const schedule = press(stateAt(2, 480), 'Enter')
    expect(schedule.action).toEqual({ type: 'schedule', col: 2, min: 480 })
    expect(schedule.cursor).toEqual({ col: 2, min: 480 })
  })

  it('a ação vale só para a tecla que a gerou', () => {
    const scheduled = press(stateAt(2, 480), 'Enter')
    expect(scheduled.action).not.toBeNull()
    expect(press(scheduled, 'ArrowDown').action).toBeNull()
  })

  it('espaço num horário livre não faz nada', () => {
    const next = press(stateAt(2, 480), ' ')
    expect(next.moving).toBeNull()
    expect(next.action).toBeNull()
  })

  it('Escape sem mover não faz nada', () => {
    expect(press(stateAt(1, 510), 'Escape')).toEqual(stateAt(1, 510))
  })
})

describe('reducer movendo', () => {
  it('espaço pega o cartão e as setas movem mantendo o cursor em cima', () => {
    const grabbed = press(stateAt(0, 540), ' ')
    expect(grabbed.moving).toEqual({
      id: 'a',
      col: 0,
      startMin: 540,
      from: { col: 0, startMin: 540 },
    })

    const down = press(grabbed, 'ArrowDown')
    expect(down.moving?.startMin).toBe(570)
    expect(down.cursor).toEqual({ col: 0, min: 570 })

    const right = press(down, 'ArrowRight')
    expect(right.moving).toEqual({
      id: 'a',
      col: 1,
      startMin: 570,
      from: { col: 0, startMin: 540 },
    })
    expect(right.cursor).toEqual({ col: 1, min: 570 })
  })

  it('espaço solta com move quando mudou de lugar', () => {
    const dropped = press(movingCard('a', 1, 570, { col: 0, startMin: 540 }), ' ')
    expect(dropped.action).toEqual({ type: 'move', id: 'a', to: { col: 1, startMin: 570 } })
    expect(dropped.moving).toBeNull()
    expect(dropped.cursor).toEqual({ col: 1, min: 570 })
  })

  it('Enter também solta', () => {
    const dropped = press(movingCard('a', 0, 600, { col: 0, startMin: 540 }), 'Enter')
    expect(dropped.action).toEqual({ type: 'move', id: 'a', to: { col: 0, startMin: 600 } })
    expect(dropped.moving).toBeNull()
  })

  it('soltar no mesmo lugar não gera ação', () => {
    const same = press(movingCard('a', 0, 540), ' ')
    expect(same.moving).toBeNull()
    expect(same.action).toBeNull()

    const sameEnter = press(movingCard('a', 0, 540), 'Enter')
    expect(sameEnter.moving).toBeNull()
    expect(sameEnter.action).toBeNull()
  })

  it('Escape devolve o cartão e o cursor ao ponto de partida', () => {
    const escaped = press(movingCard('a', 1, 570, { col: 0, startMin: 540 }), 'Escape')
    expect(escaped.moving).toBeNull()
    expect(escaped.action).toBeNull()
    expect(escaped.cursor).toEqual({ col: 0, min: 540 })
  })

  it('Escape com início fora da linha volta para a linha do início', () => {
    // `b` começa 09:15: a linha dele é 09:00.
    const grabbed = press(stateAt(1, 540), ' ')
    expect(grabbed.moving?.startMin).toBe(555)
    const escaped = press(grabbed, 'Escape')
    expect(escaped.cursor).toEqual({ col: 1, min: 540 })
  })

  it('cartão que começa fora da linha anda de 30 em 30', () => {
    const grabbed = press(stateAt(1, 540), ' ')
    const down = press(grabbed, 'ArrowDown')
    expect(down.moving?.startMin).toBe(585)
    expect(down.cursor).toEqual({ col: 1, min: 570 })

    const up = press(press(down, 'ArrowUp'), 'ArrowUp')
    expect(up.moving?.startMin).toBe(525)
    expect(up.cursor).toEqual({ col: 1, min: 510 })
  })

  it('não desce além do fim da grade nem sobe antes do começo', () => {
    let state = movingCard('c', 0, 660, { col: 0, startMin: 660 }, { col: 0, min: 660 })
    for (let i = 0; i < 40; i++) state = press(state, 'ArrowDown')
    expect(state.moving?.startMin).toBe(1080)
    expect(state.cursor).toEqual({ col: 0, min: 1080 })

    let up = movingCard('b', 1, 555)
    for (let i = 0; i < 10; i++) up = press(up, 'ArrowUp')
    // 09:15 → 08:45 → 08:15; 07:45 já ficaria antes do começo da grade.
    expect(up.moving?.startMin).toBe(495)
    expect(up.cursor).toEqual({ col: 1, min: 480 })
  })

  it('as colunas param nas pontas e o cursor acompanha', () => {
    let right = movingCard('a', 0, 540)
    right = press(right, 'ArrowRight')
    right = press(right, 'ArrowRight')
    expect(right.moving?.col).toBe(2)
    expect(press(right, 'ArrowRight').moving?.col).toBe(2)
    expect(press(right, 'ArrowRight').cursor).toEqual({ col: 2, min: 540 })

    let left = movingCard('a', 0, 540)
    left = press(left, 'ArrowLeft')
    expect(left.moving?.col).toBe(0)
    expect(left.cursor).toEqual({ col: 0, min: 540 })
  })

  it('qualquer tecla solta a peça se ela sumiu da grade recarregada', () => {
    const keys: AgendaKey[] = [
      'ArrowDown',
      'ArrowUp',
      'ArrowLeft',
      'ArrowRight',
      'Enter',
      ' ',
      'Escape',
    ]
    for (const key of keys) {
      const next = press(
        movingCard('sumiu', 1, 660, { col: 0, startMin: 540 }, { col: 1, min: 600 }),
        key,
      )
      expect(next.moving).toBeNull()
      expect(next.action).toBeNull()
      expect(next.cursor).toEqual({ col: 1, min: 600 })
    }
  })
})

describe('pureza', () => {
  it('não muta state nem grid (objetos congelados em profundidade)', () => {
    const grid: KeyGrid = {
      columns: base.columns,
      startMin: base.startMin,
      endMin: base.endMin,
      cards: base.cards.map((card) => ({ ...card })),
    }
    const grabbed = press(stateAt(0, 540), ' ')
    const state: KeyState = {
      cursor: { ...grabbed.cursor },
      moving: grabbed.moving ? { ...grabbed.moving, from: { ...grabbed.moving.from } } : null,
      action: null,
    }
    deepFreeze(grid)
    deepFreeze(state)

    for (const key of ['ArrowDown', 'ArrowRight', 'Enter', 'Escape', ' ', 'ArrowUp'] as const) {
      expect(() => press(state, key, grid)).not.toThrow()
    }
    expect(state.moving?.startMin).toBe(540)
    expect(grid.cards).toHaveLength(3)
    expect(grid.cards[1]).toEqual({ id: 'b', col: 1, startMin: 555, endMin: 585 })
  })

  it('sempre devolve objeto novo, mesmo quando nada muda', () => {
    const state = Object.freeze(stateAt(0, 480))
    const next = press(state, 'ArrowUp')
    expect(next).not.toBe(state)
    expect(next.cursor).not.toBe(state.cursor)
    expect(next).toEqual(state)

    const atEnd = Object.freeze(stateAt(2, 1170))
    expect(press(atEnd, 'ArrowDown')).not.toBe(atEnd)
  })

  it('mantém o resto do estado ao trocar de coluna', () => {
    const state = stateAt(1, 510)
    const next = press(state, 'ArrowRight')
    expect(state.cursor).toEqual({ col: 1, min: 510 })
    expect(next.cursor).toEqual({ col: 2, min: 510 })
    expect(next.moving).toBeNull()
    expect(next.action).toBeNull()
  })
})
