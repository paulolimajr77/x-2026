import { describe, expect, it } from 'vitest'
import { formatMoney } from '@/lib/money'

const normalizeSpaces = (value: string) => value.replace(/\s/g, ' ')

describe('formatMoney', () => {
  it('formata reais em pt-BR', () => {
    expect(normalizeSpaces(formatMoney(123456, 'BRL', 'pt-BR'))).toBe('R$ 1.234,56')
  })

  it('formata euros em pt-PT', () => {
    const formatted = formatMoney(123456, 'EUR', 'pt-PT')
    expect(formatted).toContain('€')
    expect(formatted.replace(/\D+$/, '').endsWith(',56')).toBe(true)
  })

  it('formata zero com duas casas', () => {
    expect(formatMoney(0, 'EUR', 'pt-PT')).toContain('0,00')
  })

  it('recusa centavos que não são inteiros', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(() => formatMoney(1.5 as any, 'BRL', 'pt-BR')).toThrow(TypeError)
  })

  it('recusa texto no lugar de número', () => {
    expect(() => formatMoney('100' as unknown as number, 'BRL', 'pt-BR')).toThrow(TypeError)
  })

  it('formata bigint sem perder precisão', () => {
    expect(normalizeSpaces(formatMoney(900719925474099312n, 'BRL', 'pt-BR'))).toBe(
      'R$ 9.007.199.254.740.993,12',
    )
  })

  it('formata bigint negativo menor que uma unidade', () => {
    expect(normalizeSpaces(formatMoney(-5n, 'BRL', 'pt-BR'))).toBe('-R$ 0,05')
  })
})
