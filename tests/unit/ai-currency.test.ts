import { describe, expect, it } from 'vitest'
import { AI_CURRENCY_SYMBOL, AI_MODULES, isAiModule, parseUsdToCents } from '@/lib/ai/currency'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

describe('dinheiro de IA', () => {
  it('é sempre dólar', () => {
    expect(AI_CURRENCY_SYMBOL).toBe('US$')
  })

  it('só os três módulos de IA contam como de IA', () => {
    expect([...AI_MODULES]).toEqual(['ai_agent', 'internal_assistant', 'ai_records'])
    for (const key of AI_MODULES) expect(isAiModule(key)).toBe(true)
    for (const key of ['base', 'auto_messages', 'social_channels', 'web_chat', 'x', '']) {
      expect(isAiModule(key), key).toBe(false)
    }
  })
})

describe('parseUsdToCents', () => {
  it.each([
    ['5', 500],
    ['0', 0],
    ['12,50', 1250],
    ['12.50', 1250],
    ['12,5', 1250],
    [' 7,05 ', 705],
    ['0.01', 1],
    ['999999999999', 99999999999900],
  ])('"%s" vira %i centavos', (text, cents) => {
    expect(parseUsdToCents(text)).toBe(cents)
  })

  it.each([
    '',
    '   ',
    'abc',
    '-1',
    '+1',
    '1,234',
    '1.234,56',
    '5,',
    ',5',
    '1e3',
    'US$ 5',
    '9999999999999',
  ])('"%s" é recusado', (text) => {
    expect(parseUsdToCents(text)).toBeNull()
  })
})

describe('textos da cota nos dois idiomas', () => {
  it.each([
    ['pt-BR', ptBR],
    ['pt-PT', ptPT],
  ])('%s: o campo é em dólar e tem ajuda', (_, messages) => {
    const detail = messages.admin.detail as Record<string, string>
    expect(detail.aiAllowance).toBe('Cota de IA por mês (US$)')
    expect(detail.aiAllowance).not.toMatch(/€|R\$/)
    expect(detail.aiAllowanceHelp).toBeTruthy()
  })

  it('os textos de ajuda e de erro são os combinados', () => {
    expect(ptBR.admin.detail.aiAllowanceHelp).toBe(
      'Sempre em dólar, para a clínica toda. Zera todo mês e não acumula. Vazio: sem cota. Se a clínica usar a própria chave ou a assinatura do ChatGPT, a cota fica parada e só entra se a conta dela falhar.',
    )
    expect(ptPT.admin.detail.aiAllowanceHelp).toBe(
      'Sempre em dólares, para a clínica toda. Volta a zero todos os meses e não acumula. Vazio: sem cota. Se a clínica usar a própria chave ou a assinatura do ChatGPT, a cota fica parada e só entra se a conta dela falhar.',
    )
    expect(ptBR.admin.errors.invalidAllowance).toBe(
      'Cota inválida: escreva um valor em dólar, zero ou mais (ex.: 5 ou 12,50).',
    )
    expect(ptPT.admin.errors.invalidAllowance).toBe(
      'Cota inválida: escreva um valor em dólares, zero ou mais (ex.: 5 ou 12,50).',
    )
  })
})
