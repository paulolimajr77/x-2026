import { describe, expect, it } from 'vitest'
import { fillTemplate } from '@/lib/messages/fill'

describe('fillTemplate', () => {
  it('troca a variável pelo valor', () => {
    expect(fillTemplate('Olá {paciente}', { paciente: 'Ana' })).toBe('Olá Ana')
  })

  it('troca todas as repetições da variável', () => {
    expect(fillTemplate('{paciente}, olá {paciente}!', { paciente: 'Ana' })).toBe('Ana, olá Ana!')
  })

  it('mantém a variável desconhecida como está', () => {
    expect(fillTemplate('Olá {paciente} da {clinica}', { paciente: 'Ana' })).toBe(
      'Olá Ana da {clinica}',
    )
  })

  it('só usa propriedade própria, não a herdada do protótipo', () => {
    for (const name of ['constructor', 'toString', '__proto__']) {
      expect(fillTemplate(`{${name}}`, {})).toBe(`{${name}}`)
    }
  })

  it('não considera chave herdada de um protótipo próprio', () => {
    const vars: Record<string, string> = Object.create({ paciente: 'Ana' })
    expect(fillTemplate('{paciente}', vars)).toBe('{paciente}')
  })

  it('faz uma passada só: valor que contém variável não é expandido de novo', () => {
    expect(fillTemplate('{paciente} e {outra}', { paciente: '{outra}', outra: 'Bia' })).toBe(
      '{outra} e Bia',
    )
  })

  it('insere o valor literalmente, sem interpretar $', () => {
    for (const value of ['$&', '$1', '$$', '$`', "$'"]) {
      expect(fillTemplate('[{valor}]', { valor: value })).toBe(`[${value}]`)
    }
  })

  it('valor vazio troca por vazio', () => {
    expect(fillTemplate('Nome: {paciente}.', { paciente: '' })).toBe('Nome: .')
  })

  it('chaves duplas viram chave simples em volta do valor', () => {
    expect(fillTemplate('{{paciente}}', { paciente: 'Ana' })).toBe('{Ana}')
    expect(fillTemplate('{{{paciente}}}', { paciente: 'Ana' })).toBe('{{Ana}}')
  })

  it('não troca o que não é variável', () => {
    for (const tpl of ['{ paciente }', '{}', '{paciente', 'paciente}', '{1abc}', '{a-b}']) {
      expect(fillTemplate(tpl, { paciente: 'Ana', '1abc': 'x', 'a-b': 'y' })).toBe(tpl)
    }
  })

  it('aceita nome com sublinhado, dígito e maiúscula', () => {
    expect(fillTemplate('{_x} {Paciente_2}', { _x: 'a', Paciente_2: 'b' })).toBe('a b')
  })

  it('texto sem variável fica igual', () => {
    expect(fillTemplate('Sem variáveis aqui.', { paciente: 'Ana' })).toBe('Sem variáveis aqui.')
  })

  it('não muta o objeto de variáveis', () => {
    const vars = { paciente: 'Ana' }
    fillTemplate('{paciente}', vars)
    expect(vars).toEqual({ paciente: 'Ana' })
  })
})
