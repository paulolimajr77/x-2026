import { describe, expect, it } from 'vitest'
import { externalIdForms, extractExternalId, normalizeSentAt } from '@/lib/channels/normalize'

const NOW = new Date('2026-12-12T12:00:00.000Z')
const SEC = Math.floor(new Date('2026-12-12T10:00:00.000Z').getTime() / 1000)

describe('normalizeSentAt', () => {
  it('segundos', () => {
    expect(normalizeSentAt(SEC, NOW).toISOString()).toBe('2026-12-12T10:00:00.000Z')
  })

  it('milissegundos', () => {
    expect(normalizeSentAt(SEC * 1000, NOW).toISOString()).toBe('2026-12-12T10:00:00.000Z')
  })

  it('nanossegundos', () => {
    expect(normalizeSentAt(SEC * 1_000_000_000, NOW).toISOString()).toBe('2026-12-12T10:00:00.000Z')
  })

  it('texto numérico', () => {
    expect(normalizeSentAt(String(SEC), NOW).toISOString()).toBe('2026-12-12T10:00:00.000Z')
    expect(normalizeSentAt(String(SEC * 1000), NOW).toISOString()).toBe('2026-12-12T10:00:00.000Z')
  })

  it('objeto Date válido passa', () => {
    const d = new Date('2026-12-11T08:00:00.000Z')
    expect(normalizeSentAt(d, NOW).toISOString()).toBe(d.toISOString())
  })

  it('ausente, inválido ou lixo: agora', () => {
    expect(normalizeSentAt(undefined, NOW)).toEqual(NOW)
    expect(normalizeSentAt(null, NOW)).toEqual(NOW)
    expect(normalizeSentAt('abc', NOW)).toEqual(NOW)
    expect(normalizeSentAt(Number.NaN, NOW)).toEqual(NOW)
    expect(normalizeSentAt(new Date('invalido'), NOW)).toEqual(NOW)
    expect(normalizeSentAt({}, NOW)).toEqual(NOW)
  })

  it('antes de 2000: agora', () => {
    expect(normalizeSentAt(1_000_000, NOW)).toEqual(NOW)
    expect(normalizeSentAt(0, NOW)).toEqual(NOW)
    expect(normalizeSentAt(-5, NOW)).toEqual(NOW)
  })

  it('mais de 1 dia no futuro: agora; até 1 dia passa', () => {
    expect(normalizeSentAt(SEC + 3 * 86400, NOW)).toEqual(NOW)
    expect(normalizeSentAt(SEC + 3600 * 5, NOW).toISOString()).toBe('2026-12-12T15:00:00.000Z')
  })
})

describe('extractExternalId', () => {
  it('texto e número', () => {
    expect(extractExternalId('ABC123')).toBe('ABC123')
    expect(extractExternalId(12345)).toBe('12345')
  })

  it('aparado', () => {
    expect(extractExternalId('  ABC  ')).toBe('ABC')
  })

  it('{_serialized}', () => {
    expect(extractExternalId({ _serialized: 'false_5511900000001@c.us_3EB0ABC' })).toBe(
      'false_5511900000001@c.us_3EB0ABC',
    )
  })

  it('{id: ...} em qualquer forma, até 3 níveis', () => {
    expect(extractExternalId({ id: 'X1' })).toBe('X1')
    expect(extractExternalId({ id: { _serialized: 'X2' } })).toBe('X2')
    expect(extractExternalId({ id: { id: { _serialized: 'X3' } } })).toBe('X3')
  })

  it('mais fundo que 3 níveis: nulo', () => {
    expect(extractExternalId({ id: { id: { id: { id: 'X4' } } } })).toBeNull()
  })

  it('vazio, ausente, lixo ou maior que 200: nulo', () => {
    expect(extractExternalId('')).toBeNull()
    expect(extractExternalId('   ')).toBeNull()
    expect(extractExternalId(undefined)).toBeNull()
    expect(extractExternalId(null)).toBeNull()
    expect(extractExternalId({})).toBeNull()
    expect(extractExternalId('x'.repeat(201))).toBeNull()
    expect(extractExternalId('x'.repeat(200))).toHaveLength(200)
  })
})

describe('externalIdForms', () => {
  it('id composto: o inteiro e a ponta', () => {
    expect(externalIdForms('false_5511900000001@c.us_3EB0ABC')).toEqual([
      'false_5511900000001@c.us_3EB0ABC',
      '3EB0ABC',
    ])
  })

  it('id simples: só ele', () => {
    expect(externalIdForms('3EB0ABC')).toEqual(['3EB0ABC'])
  })
})
