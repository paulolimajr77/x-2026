// Contas da grade: o pedaço de um bloqueio em cada dia, onde um cartão arrastado cai e o que muda.
import { describe, expect, it } from 'vitest'
import {
  coversBlock,
  droppedStart,
  moveTarget,
  segmentOn,
  dropOutcome,
} from '@/lib/agenda/grid-move'

const block = { startDay: '2027-03-15', startMin: 720, endDay: '2027-03-17', endMin: 600 }

describe('segmentOn', () => {
  it('corta o bloqueio de vários dias em cada dia', () => {
    expect(segmentOn(block, '2027-03-14')).toBeNull()
    expect(segmentOn(block, '2027-03-15')).toEqual({ startMin: 720, endMin: 1440 })
    expect(segmentOn(block, '2027-03-16')).toEqual({ startMin: 0, endMin: 1440 })
    expect(segmentOn(block, '2027-03-17')).toEqual({ startMin: 0, endMin: 600 })
    expect(segmentOn(block, '2027-03-18')).toBeNull()
  })

  it('o que termina à meia-noite não aparece no dia seguinte', () => {
    expect(segmentOn({ ...block, endMin: 0 }, '2027-03-17')).toBeNull()
  })
})

describe('droppedStart', () => {
  const bounds = { startMin: 540, endMin: 1080 }

  it('anda em passos de 30 minutos', () => {
    expect(droppedStart(540, 128, 64 / 60, 60, bounds)).toBe(660)
    expect(droppedStart(555, 40, 64 / 60, 60, bounds)).toBe(585)
  })

  it('arrasto curto não muda e o cartão não sai da grade', () => {
    expect(droppedStart(555, 10, 64 / 60, 60, bounds)).toBe(555)
    expect(droppedStart(600, -900, 64 / 60, 60, bounds)).toBe(540)
    expect(droppedStart(600, 900, 64 / 60, 60, bounds)).toBe(1020)
  })
})

describe('moveTarget', () => {
  const card = { day: '2027-03-15', startMin: 540, professionalId: 'p1', roomId: 'r1' }

  it('nada mudou: não há o que gravar', () => {
    expect(moveTarget(card, { day: card.day, professionalId: 'p1' }, 540)).toBeNull()
    expect(moveTarget(card, { day: card.day, roomId: 'r1' }, 540)).toBeNull()
  })

  it('muda o início, o profissional ou a sala conforme a coluna', () => {
    expect(moveTarget(card, { day: card.day, professionalId: 'p1' }, 660)).toEqual({
      date: card.day,
      time: '11:00',
      professionalId: null,
      roomId: null,
    })
    expect(moveTarget(card, { day: card.day, professionalId: 'p2' }, 540)).toMatchObject({
      professionalId: 'p2',
      roomId: null,
    })
    expect(moveTarget(card, { day: card.day, roomId: 'r2' }, 540)).toMatchObject({
      professionalId: null,
      roomId: 'r2',
    })
    expect(moveTarget(card, { day: '2027-03-16' }, 540)).toMatchObject({ date: '2027-03-16' })
  })
})

describe('coversBlock', () => {
  const card = { professionalId: 'p1', startMin: 720, durationMin: 60 }
  const at = (startMin: number, endMin: number, professionalId = 'p1') => [
    { id: 'b', professionalId, startMin, endMin },
  ]

  it('só o bloqueio do mesmo profissional que se sobrepõe', () => {
    expect(coversBlock(card, at(750, 810))).toBe(true)
    expect(coversBlock(card, at(780, 840))).toBe(false)
    expect(coversBlock(card, at(660, 720))).toBe(false)
    expect(coversBlock(card, at(720, 780, 'p2'))).toBe(false)
    expect(coversBlock(card, [])).toBe(false)
  })
})

describe('dropOutcome — soltar numa coluna', () => {
  const open = { key: 'r1', slot: { day: '2027-03-16', roomId: 'r1' } }
  const archived = { key: 'r2', slot: undefined, refusal: 'roomArchived' as const }
  const card = { roomId: 'r1', startMin: 600 }

  it('coluna que recebe devolve o destino', () => {
    expect(dropOutcome(open, card, 630)).toEqual({ slot: open.slot })
  })

  it('sala arquivada devolve o aviso, nunca silêncio', () => {
    expect(dropOutcome(archived, card, 600)).toEqual({ refusal: 'roomArchived' })
  })

  it('quem já está na sala arquivada e não saiu do lugar não ganha aviso', () => {
    expect(dropOutcome(archived, { roomId: 'r2', startMin: 600 }, 600)).toBeNull()
    expect(dropOutcome(archived, { roomId: 'r2', startMin: 600 }, 630)).toEqual({
      refusal: 'roomArchived',
    })
  })

  it('coluna sem destino e sem motivo não faz nada', () => {
    expect(dropOutcome({ key: 'x' }, card, 600)).toBeNull()
    expect(dropOutcome(undefined, card, 600)).toBeNull()
  })
})
