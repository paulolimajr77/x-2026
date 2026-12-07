import { describe, expect, it } from 'vitest'
import { returnBucket, returnCounts } from '@/lib/patients/return'

describe('returnBucket', () => {
  it('ativo: 0 e 29 dias caem em 0_30', () => {
    expect(returnBucket(0, 'active')).toBe('0_30')
    expect(returnBucket(29, 'active')).toBe('0_30')
  })

  it('ativo: 30 e 59 dias caem em 30_60', () => {
    expect(returnBucket(30, 'active')).toBe('30_60')
    expect(returnBucket(59, 'active')).toBe('30_60')
  })

  it('ativo: 60 e 89 dias caem em 60_90', () => {
    expect(returnBucket(60, 'active')).toBe('60_90')
    expect(returnBucket(89, 'active')).toBe('60_90')
  })

  it('ativo: 90 ou mais caem em 90_plus', () => {
    expect(returnBucket(90, 'active')).toBe('90_plus')
    expect(returnBucket(5000, 'active')).toBe('90_plus')
  })

  it('inativo é sempre inactive, mesmo sem dias', () => {
    expect(returnBucket(10, 'inactive')).toBe('inactive')
    expect(returnBucket(null, 'inactive')).toBe('inactive')
    expect(returnBucket(-1, 'inactive')).toBe('inactive')
    expect(returnBucket(NaN, 'inactive')).toBe('inactive')
  })

  it('ativo sem dias válidos não entra em faixa', () => {
    expect(returnBucket(null, 'active')).toBeNull()
    expect(returnBucket(-1, 'active')).toBeNull()
    expect(returnBucket(1.5, 'active')).toBeNull()
    expect(returnBucket(NaN, 'active')).toBeNull()
    expect(returnBucket(Infinity, 'active')).toBeNull()
    expect(returnBucket(-Infinity, 'active')).toBeNull()
  })
})

describe('returnCounts', () => {
  it('lista vazia zera tudo', () => {
    expect(returnCounts([])).toEqual({
      queue: 0,
      '90_plus': 0,
      '60_90': 0,
      '30_60': 0,
      '0_30': 0,
      inactive: 0,
      ended_package: 0,
    })
  })

  it('conta cada faixa e a fila soma 60_90 com 90_plus', () => {
    const counts = returnCounts([
      '0_30',
      '0_30',
      '30_60',
      '60_90',
      '90_plus',
      '90_plus',
      '90_plus',
      'inactive',
      null,
      null,
    ])
    expect(counts).toEqual({
      queue: 4,
      '90_plus': 3,
      '60_90': 1,
      '30_60': 1,
      '0_30': 2,
      inactive: 1,
      ended_package: 0,
    })
  })

  it('sozinho null não conta em nada', () => {
    expect(returnCounts([null, null]).queue).toBe(0)
    expect(returnCounts([null, null]).inactive).toBe(0)
    expect(returnCounts([null, null])['0_30']).toBe(0)
  })
})
