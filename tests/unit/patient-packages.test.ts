import { describe, expect, it } from 'vitest'
import { activePackages, daysBetween } from '@/lib/patients/packages'

const sale = (over: Partial<Parameters<typeof activePackages>[0][number]>) => ({
  id: 'a',
  service: 'Fisioterapia',
  quantity: 5,
  remaining: 5,
  done: 0,
  scheduled: 0,
  validUntil: null,
  ...over,
})

describe('activePackages', () => {
  it('soma os pacotes ativos e separa marcados de por marcar', () => {
    const result = activePackages(
      [
        sale({ remaining: 4, done: 1, scheduled: 1 }),
        sale({ id: 'b', quantity: 10, remaining: 10 }),
      ],
      '2026-12-05',
    )
    expect(result).toMatchObject({ remaining: 14, quantity: 15, scheduled: 1, unscheduled: 13 })
    expect(result.items.map((s) => [s.id, s.unscheduled])).toEqual([
      ['a', 3],
      ['b', 10],
    ])
  })
  it('deixa de fora o esgotado e o vencido; o que vence hoje ainda vale', () => {
    const result = activePackages(
      [
        sale({ id: 'esgotado', remaining: 0, done: 5 }),
        sale({ id: 'vencido', validUntil: '2026-12-04' }),
        sale({ id: 'hoje', validUntil: '2026-12-05' }),
      ],
      '2026-12-05',
    )
    expect(result.items.map((s) => s.id)).toEqual(['hoje'])
    expect(result.quantity).toBe(5)
  })
  it('mais marcações do que saldo não dá por marcar negativo', () => {
    expect(activePackages([sale({ remaining: 1, scheduled: 3 })], '2026-12-05').unscheduled).toBe(0)
  })
})

describe('daysBetween', () => {
  it('conta dias civis', () => {
    expect(daysBetween('2026-12-05', '2026-12-05')).toBe(0)
    expect(daysBetween('2026-02-28', '2026-03-01')).toBe(1)
    expect(daysBetween('2025-12-31', '2026-12-31')).toBe(365)
  })
})
