// O horário que o quadro "+ Agendar" aponta: a mesma conta do clique no fundo da coluna.
import { describe, expect, it } from 'vitest'
import { PX_PER_MIN, slotMinuteAt } from '@/lib/agenda/grid-hover'

const bounds = { startMin: 8 * 60, endMin: 18 * 60 }
const px = (minutes: number) => minutes * PX_PER_MIN

describe('slotMinuteAt', () => {
  it('no primeiro minuto devolve o início da grade', () => {
    expect(slotMinuteAt(bounds, 0)).toBe(480)
  })

  it('29 minutos depois ainda é o mesmo passo de 30', () => {
    expect(slotMinuteAt(bounds, px(29))).toBe(480)
  })

  it('exatamente na linha cai no passo seguinte', () => {
    expect(slotMinuteAt(bounds, px(30))).toBe(510)
    expect(slotMinuteAt(bounds, px(60))).toBe(540)
  })

  it('no fim da grade devolve o fim do período', () => {
    expect(slotMinuteAt(bounds, px(bounds.endMin - bounds.startMin))).toBe(bounds.endMin)
  })

  it('grade que começa fora da hora cheia anda a partir do início dela', () => {
    expect(slotMinuteAt({ startMin: 510, endMin: 1080 }, 0)).toBe(510)
    expect(slotMinuteAt({ startMin: 510, endMin: 1080 }, px(29))).toBe(510)
  })
})
