import { describe, expect, it } from 'vitest'
import { packageImpact, type PackageBalance } from '@/lib/agenda/package-impact'

const balance = (overrides: Partial<PackageBalance> = {}): PackageBalance => ({
  remaining: 5,
  scheduled: 0,
  unscheduled: 5,
  ...overrides,
})

describe('packageImpact', () => {
  it('agendado separa uma sessão sem consumir o pacote', () => {
    expect(packageImpact(balance(), 'scheduled')).toEqual({
      before: { remaining: 5, scheduled: 0, unscheduled: 5 },
      after: { remaining: 5, scheduled: 1, unscheduled: 4 },
    })
  })

  it('atendido consome uma sessão do pacote', () => {
    expect(packageImpact(balance(), 'done')).toEqual({
      before: { remaining: 5, scheduled: 0, unscheduled: 5 },
      after: { remaining: 4, scheduled: 0, unscheduled: 4 },
    })
  })

  it('falta sem aviso consome igual a atendido', () => {
    expect(packageImpact(balance(), 'no_show')).toEqual({
      before: { remaining: 5, scheduled: 0, unscheduled: 5 },
      after: { remaining: 4, scheduled: 0, unscheduled: 4 },
    })
  })

  it('cancelado não consome nada', () => {
    expect(packageImpact(balance(), 'cancelled')).toEqual({
      before: { remaining: 5, scheduled: 0, unscheduled: 5 },
      after: { remaining: 5, scheduled: 0, unscheduled: 5 },
    })
  })

  it('cancelado não consome nada nem com o pacote esgotado', () => {
    expect(packageImpact(balance({ unscheduled: 0 }), 'cancelled')).toEqual({
      before: { remaining: 5, scheduled: 0, unscheduled: 0 },
      after: { remaining: 5, scheduled: 0, unscheduled: 0 },
    })
  })

  it('pacote sem sessão pendente recusa agendar', () => {
    expect(() => packageImpact(balance({ unscheduled: 0 }), 'scheduled')).toThrow('sale_exhausted')
  })

  it('pacote sem sessão pendente recusa atendido e falta', () => {
    expect(() => packageImpact(balance({ unscheduled: 0 }), 'done')).toThrow('sale_exhausted')
    expect(() => packageImpact(balance({ unscheduled: 0 }), 'no_show')).toThrow('sale_exhausted')
  })

  it('saldo inválido é recusado', () => {
    for (const key of ['remaining', 'scheduled', 'unscheduled'] as const) {
      for (const value of [-1, 1.5, Number.NaN]) {
        expect(() => packageImpact(balance({ [key]: value }), 'scheduled')).toThrow(
          'invalid_balance',
        )
      }
    }
  })

  it('before e after são objetos novos e a entrada não muda', () => {
    const input = balance()
    const result = packageImpact(input, 'done')
    expect(result.before).not.toBe(result.after)
    expect(result.before).not.toBe(input)
    expect(result.after).not.toBe(input)
    expect(input).toEqual({ remaining: 5, scheduled: 0, unscheduled: 5 })
  })

  it('saldo congelado não quebra', () => {
    const input = balance()
    Object.freeze(input)
    expect(packageImpact(input, 'scheduled').after).toEqual({
      remaining: 5,
      scheduled: 1,
      unscheduled: 4,
    })
  })

  it('agendado preserva o restante mesmo com uma sessão só', () => {
    expect(
      packageImpact({ remaining: 1, scheduled: 2, unscheduled: 1 }, 'scheduled').after,
    ).toEqual({ remaining: 1, scheduled: 3, unscheduled: 0 })
  })
})
