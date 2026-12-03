import { describe, expect, it } from 'vitest'
import { capOverlaps, layoutDay, type LayoutItem } from '@/lib/agenda/layout'

const item = (id: string, startMin: number, endMin: number): LayoutItem => ({
  id,
  startMin,
  endMin,
})

const cap = (items: LayoutItem[], max?: number) => capOverlaps(items, layoutDay(items), max)

describe('layoutDay', () => {
  it('sobrepostos ficam lado a lado e a coluna livre é reaproveitada', () => {
    expect(layoutDay([item('a', 540, 600), item('b', 570, 630), item('c', 600, 660)])).toEqual({
      a: { col: 0, cols: 2 },
      b: { col: 1, cols: 2 },
      c: { col: 0, cols: 2 },
    })
  })

  it('quem só encosta não divide a largura', () => {
    expect(layoutDay([item('a', 540, 600), item('b', 600, 660)])).toEqual({
      a: { col: 0, cols: 1 },
      b: { col: 0, cols: 1 },
    })
  })

  it('cada grupo tem a própria largura, em qualquer ordem de entrada', () => {
    const out = layoutDay([item('d', 800, 830), item('b', 540, 600), item('a', 540, 600)])
    expect(out.a).toEqual({ col: 0, cols: 2 })
    expect(out.b).toEqual({ col: 1, cols: 2 })
    expect(out.d).toEqual({ col: 0, cols: 1 })
  })

  it('dia vazio', () => {
    expect(layoutDay([])).toEqual({})
  })
})

describe('capOverlaps', () => {
  it('4 no mesmo horário: 2 aparecem e um "+N" com os outros 2', () => {
    const out = cap(['a', 'b', 'c', 'd'].map((id) => item(id, 540, 600)))
    expect(out.shown).toEqual(['a', 'b'])
    expect(out.overflow).toEqual([{ startMin: 540, endMin: 600, ids: ['c', 'd'] }])
  })

  it('3 no mesmo horário: todos aparecem', () => {
    const out = cap(['a', 'b', 'c'].map((id) => item(id, 540, 600)))
    expect(out.shown).toEqual(['a', 'b', 'c'])
    expect(out.overflow).toEqual([])
  })

  it('o "+N" cobre do primeiro início ao último fim dos escondidos', () => {
    const out = cap([
      item('a', 540, 660),
      item('b', 540, 660),
      item('c', 550, 580),
      item('d', 560, 620),
    ])
    expect(out.shown).toEqual(['a', 'b'])
    expect(out.overflow).toEqual([{ startMin: 550, endMin: 620, ids: ['c', 'd'] }])
  })

  it('escondidos separados no tempo ganham um "+N" cada trecho', () => {
    const out = cap([
      item('a', 540, 720),
      item('b', 540, 720),
      item('c', 540, 570),
      item('d', 540, 570),
      item('e', 660, 690),
      item('f', 660, 690),
    ])
    expect(out.shown).toEqual(['a', 'b'])
    expect(out.overflow).toEqual([
      { startMin: 540, endMin: 570, ids: ['c', 'd'] },
      { startMin: 660, endMin: 690, ids: ['e', 'f'] },
    ])
  })

  it('grupo pequeno não é cortado por causa de outro grupo grande', () => {
    const out = cap([
      ...['a', 'b', 'c', 'd'].map((id) => item(id, 540, 600)),
      item('x', 700, 730),
      item('y', 700, 730),
      item('z', 700, 730),
    ])
    expect(out.shown).toEqual(['a', 'b', 'x', 'y', 'z'])
    expect(out.overflow).toHaveLength(1)
  })
})
