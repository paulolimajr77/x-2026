import { describe, expect, it } from 'vitest'
import { maskTaxId } from '@/lib/patients/mask'

describe('maskTaxId', () => {
  it('CPF: mostra o miolo e esconde o resto', () => {
    expect(maskTaxId('529.982.247-25', 'cpf')).toBe('***.982.247-**')
    expect(maskTaxId('52998224725', 'cpf')).toBe('***.982.247-**')
    expect(maskTaxId(' 529 982 247 25 ', 'cpf')).toBe('***.982.247-**')
    expect(maskTaxId('529/982-247.25', 'cpf')).toBe('***.982.247-**')
  })

  it('NIF: mostra as posições 4 a 6', () => {
    expect(maskTaxId('123456789', 'nif')).toBe('***456***')
    expect(maskTaxId('123 456 789', 'nif')).toBe('***456***')
    expect(maskTaxId('123.456.789', 'nif')).toBe('***456***')
  })

  it('CNPJ: mostra só a filial, em maiúsculas', () => {
    expect(maskTaxId('12.345.678/0001-95', 'cnpj')).toBe('**.***.***/0001-**')
    expect(maskTaxId('12345678000195', 'cnpj')).toBe('**.***.***/0001-**')
    expect(maskTaxId('12abc34501de35', 'cnpj')).toBe('**.***.***/01DE-**')
    expect(maskTaxId('12.ABC.345/01DE-35', 'cnpj')).toBe('**.***.***/01DE-**')
  })

  it('vazio depois da limpeza vira string vazia', () => {
    expect(maskTaxId('', 'cpf')).toBe('')
    expect(maskTaxId(' . - / ', 'nif')).toBe('')
    expect(maskTaxId('   ', 'cnpj')).toBe('')
  })

  it('formato inválido vira ***', () => {
    expect(maskTaxId('5299822472', 'cpf')).toBe('***')
    expect(maskTaxId('529982247251', 'cpf')).toBe('***')
    expect(maskTaxId('5299822472a', 'cpf')).toBe('***')
    expect(maskTaxId('12345678', 'nif')).toBe('***')
    expect(maskTaxId('1234567890', 'nif')).toBe('***')
    expect(maskTaxId('1234567890', 'cnpj')).toBe('***')
    expect(maskTaxId('12ABC34501DE3X', 'cnpj')).toBe('***')
    expect(maskTaxId('12ABC34501DE3', 'cnpj')).toBe('***')
  })

  it('não confere dígito verificador', () => {
    expect(maskTaxId('000.000.000-00', 'cpf')).toBe('***.000.000-**')
    expect(maskTaxId('11111111111', 'cpf')).toBe('***.111.111-**')
    expect(maskTaxId('000000000', 'nif')).toBe('***000***')
  })

  it('nunca devolve pedaço do valor quando o formato é inválido', () => {
    for (const value of ['x', '5299', 'abc.def.ghi-jk', '12.345.678/0001-9']) {
      expect(maskTaxId(value, 'cpf')).toBe('***')
    }
  })
})

describe('maskTaxId com letra fora de A–Z', () => {
  it('recusa caractere que muda ao virar maiúscula', () => {
    expect(maskTaxId('0123456789ß12', 'cnpj')).toBe('***')
    expect(maskTaxId('12345678000ſ95', 'cnpj')).toBe('***')
  })
})
