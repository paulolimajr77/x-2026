import { describe, expect, it } from 'vitest'
import { validateTaxId } from '@/lib/country/tax-id'

describe('validateTaxId', () => {
  it('CPF: aceita válido (com ou sem máscara) e recusa dígito errado', () => {
    expect(validateTaxId('cpf', '529.982.247-25')).toBe(true)
    expect(validateTaxId('cpf', '52998224725')).toBe(true)
    expect(validateTaxId('cpf', '529.982.247-24')).toBe(false)
  })
  it('CPF: recusa sequência repetida, tamanho errado e lixo', () => {
    expect(validateTaxId('cpf', '111.111.111-11')).toBe(false)
    expect(validateTaxId('cpf', '5299822472')).toBe(false)
    expect(validateTaxId('cpf', 'abc')).toBe(false)
    expect(validateTaxId('cpf', '')).toBe(false)
  })
  it('CNPJ: aceita válido e recusa inválido', () => {
    expect(validateTaxId('cnpj', '11.222.333/0001-81')).toBe(true)
    expect(validateTaxId('cnpj', '11222333000181')).toBe(true)
    expect(validateTaxId('cnpj', '11.222.333/0001-82')).toBe(false)
    expect(validateTaxId('cnpj', '00.000.000/0000-00')).toBe(false)
  })
  it('CNPJ alfanumérico (a partir de jul/2026)', () => {
    expect(validateTaxId('cnpj', '12.ABC.345/01DE-35')).toBe(true)
    expect(validateTaxId('cnpj', '12abc34501de35')).toBe(true)
    expect(validateTaxId('cnpj', '12.ABC.345/01DE-36')).toBe(false)
    expect(validateTaxId('cnpj', '12.ABC.345/01DE-3A')).toBe(false)
  })
  it('tipo de documento desconhecido é recusado', () => {
    expect(validateTaxId('ssn' as never, '123456789')).toBe(false)
  })
  it('NIF: aceita válido e recusa dígito errado, tamanho e prefixo inexistente', () => {
    expect(validateTaxId('nif', '123456789')).toBe(true)
    expect(validateTaxId('nif', '123 456 789')).toBe(true)
    expect(validateTaxId('nif', '123456788')).toBe(false)
    expect(validateTaxId('nif', '12345678')).toBe(false)
    expect(validateTaxId('nif', '423456780')).toBe(false)
    expect(validateTaxId('nif', '730000000')).toBe(false)
  })
})
