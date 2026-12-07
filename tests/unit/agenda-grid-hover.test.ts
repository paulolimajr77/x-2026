// O horário que o quadro "+ Agendar" aponta: a mesma conta do clique no fundo da coluna.
import { describe, expect, it } from 'vitest'
import { hoverTone, PX_PER_MIN, slotMinuteAt, slotWarning } from '@/lib/agenda/grid-hover'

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

describe('quadro em feriado e fora do horário', () => {
  const open = { startMin: 8 * 60, endMin: 18 * 60 }

  it('feriado avisa mesmo dentro do horário', () => {
    expect(slotWarning({ holiday: true, open }, 600)).toBe('holiday')
  })

  it('fora do horário e dia fechado avisam; dentro, nada', () => {
    expect(slotWarning({ open }, 18 * 60)).toBe('outside')
    expect(slotWarning({ open: null }, 600)).toBe('outside')
    expect(slotWarning({ open }, 600)).toBeNull()
  })

  it('com aviso o quadro é cinza de fundo, borda e texto; sem aviso, a cor da clínica', () => {
    for (const warning of ['holiday', 'outside'] as const) {
      const tone = hoverTone(warning).split(' ')
      expect(tone).toContain('bg-muted')
      expect(tone).toContain('border-muted-foreground')
      expect(tone).toContain('text-muted-foreground')
    }
    expect(hoverTone(null)).toContain('border-brand')
    expect(hoverTone(null)).not.toContain('bg-muted')
  })
})
