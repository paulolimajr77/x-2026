import { createTranslator } from 'next-intl'
import { describe, expect, it } from 'vitest'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const translator = (locale: 'pt-BR' | 'pt-PT') =>
  createTranslator({
    locale,
    messages: locale === 'pt-BR' ? ptBR : ptPT,
    namespace: 'patients',
  })

describe('rodapé da lista de pacientes', () => {
  it('pt-PT diz quantos aparecem na página e o total', () => {
    expect(translator('pt-PT')('count', { shown: 6, total: 148 })).toBe(
      'A mostrar 6 de 148 pacientes',
    )
  })

  it('pt-PT usa o singular quando o total é um', () => {
    expect(translator('pt-PT')('count', { shown: 1, total: 1 })).toBe('A mostrar 1 de 1 paciente')
  })

  it('o plural segue o total, não quantos aparecem', () => {
    expect(translator('pt-PT')('count', { shown: 1, total: 51 })).toBe(
      'A mostrar 1 de 51 pacientes',
    )
  })

  it('pt-BR segue a mesma conta, com singular', () => {
    expect(translator('pt-BR')('count', { shown: 6, total: 148 })).toContain('6 de 148 pacientes')
    expect(translator('pt-BR')('count', { shown: 1, total: 1 })).toMatch(/ 1 de 1 paciente$/)
  })
})

describe('linha do dependente na lista', () => {
  it.each(['pt-PT', 'pt-BR'] as const)('%s: em minúscula, como no desenho', (locale) => {
    expect(translator(locale)('table.dependentOf', { name: 'Marina Almeida' })).toBe(
      'dependente de Marina Almeida',
    )
  })
})
