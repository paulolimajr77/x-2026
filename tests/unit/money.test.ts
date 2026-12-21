import { describe, expect, it } from 'vitest'
import { formatMoney, formatUsdMicros, parseUsdPerMtok, usdMicrosToInput } from '@/lib/money'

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

describe('dólar da IA (micros)', () => {
  it('mostra a fração: até 6 casas e no mínimo 2 (gasto pequeno não some nem sobe ao centavo)', () => {
    expect(formatUsdMicros(4_200_000)).toBe('US$ 4,20')
    expect(formatUsdMicros(1_234_560_000)).toBe('US$ 1.234,56')
    expect(formatUsdMicros(600)).toBe('US$ 0,0006')
    expect(formatUsdMicros(584)).toBe('US$ 0,000584')
    expect(formatUsdMicros(1)).toBe('US$ 0,000001')
    expect(formatUsdMicros(10_000)).toBe('US$ 0,01')
    expect(formatUsdMicros(0)).toBe('US$ 0,00')
  })

  it('segue o idioma da clínica (pt-PT usa o mesmo separador, en usa ponto) e padrão pt-BR', () => {
    expect(formatUsdMicros(600, 'pt-PT')).toBe('US$ 0,0006')
    expect(formatUsdMicros(4_200_000, 'en-US')).toBe('US$ 4.20')
    expect(formatUsdMicros(600)).toBe(formatUsdMicros(600, 'pt-BR'))
  })

  it('valor esquisito do banco não quebra a tela', () => {
    expect(formatUsdMicros(Number.NaN)).toBe('US$ 0,00')
    expect(formatUsdMicros(null as unknown as number)).toBe('US$ 0,00')
    expect(formatUsdMicros(-5)).toBe('US$ 0,00')
    expect(formatUsdMicros(Number.POSITIVE_INFINITY)).toBe('US$ 0,00')
    expect(formatUsdMicros(9_999_999_000_000)).toBe('US$ 9.999.999,00')
  })

  it('lê o preço por milhão de tokens e volta', () => {
    expect(parseUsdPerMtok('2,50')).toBe(2_500_000)
    expect(parseUsdPerMtok('2.5')).toBe(2_500_000)
    expect(parseUsdPerMtok('0,075')).toBe(75_000)
    expect(parseUsdPerMtok('10000')).toBe(10_000_000_000)
    for (const bad of ['', '-1', '1,1234567', '1.234,5', '10000,01', 'abc']) {
      expect(parseUsdPerMtok(bad), bad).toBeNull()
    }
    expect(usdMicrosToInput(2_500_000)).toBe('2,50')
    expect(usdMicrosToInput(75_000)).toBe('0,075')
    expect(usdMicrosToInput(3_000_000)).toBe('3,00')
    expect(usdMicrosToInput(1)).toBe('0,000001')
  })
})
