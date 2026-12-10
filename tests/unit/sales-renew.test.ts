import { describe, expect, it } from 'vitest'
import { renewalStart } from '@/lib/sales/renew'

describe('renewalStart', () => {
  it('plano que ainda não acabou: o dia seguinte ao fim', () => {
    expect(renewalStart('2027-01-31', '2027-01-20')).toBe('2027-02-01')
    expect(renewalStart('2027-12-31', '2027-12-31')).toBe('2028-01-01')
  })

  it('plano que já acabou, ou sem fim guardado: hoje', () => {
    expect(renewalStart('2027-01-31', '2027-02-10')).toBe('2027-02-10')
    expect(renewalStart(null, '2027-02-10')).toBe('2027-02-10')
  })
})
