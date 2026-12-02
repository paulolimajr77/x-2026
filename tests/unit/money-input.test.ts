import { describe, expect, it } from 'vitest'
import { parseMoneyInput } from '@/lib/money'

describe('parseMoneyInput', () => {
  it('"100" vale 100,00 (10000 centavos), não 1,00', () => {
    expect(parseMoneyInput('100', 'pt-PT')).toBe(10000)
    expect(parseMoneyInput('100', 'pt-BR')).toBe(10000)
  })

  it('aceita vírgula decimal e separador de milhar', () => {
    expect(parseMoneyInput('1.234,56', 'pt-BR')).toBe(123456)
    expect(parseMoneyInput('12,5', 'pt-PT')).toBe(1250)
    expect(parseMoneyInput('0,05', 'pt-BR')).toBe(5)
    expect(parseMoneyInput('1 234,56', 'pt-PT')).toBe(123456)
    expect(parseMoneyInput('1\u00a0234,56', 'pt-PT')).toBe(123456)
  })

  it('aceita o símbolo da moeda e espaços nas pontas', () => {
    expect(parseMoneyInput(' R$ 150,00 ', 'pt-BR')).toBe(15000)
    expect(parseMoneyInput('130 €', 'pt-PT')).toBe(13000)
  })

  it('aceita ponto como decimal quando só há um ponto e 1 ou 2 casas', () => {
    expect(parseMoneyInput('12.5', 'pt-PT')).toBe(1250)
    expect(parseMoneyInput('1.234', 'pt-BR')).toBe(123400)
  })

  it('devolve zero para "0" (a regra de "maior que zero" é de quem usa)', () => {
    expect(parseMoneyInput('0', 'pt-BR')).toBe(0)
  })

  it('recusa texto, negativo, vazio e mais de duas casas', () => {
    expect(parseMoneyInput('abc', 'pt-BR')).toBeNull()
    expect(parseMoneyInput('-5', 'pt-PT')).toBeNull()
    expect(parseMoneyInput('', 'pt-PT')).toBeNull()
    expect(parseMoneyInput('   ', 'pt-PT')).toBeNull()
    expect(parseMoneyInput('1,234', 'pt-BR')).toBeNull()
    expect(parseMoneyInput('1,2,3', 'pt-BR')).toBeNull()
    expect(parseMoneyInput('12a', 'pt-BR')).toBeNull()
  })

  it('recusa valor absurdo que perderia precisão', () => {
    expect(parseMoneyInput('99999999999999999999', 'pt-BR')).toBeNull()
  })
})
