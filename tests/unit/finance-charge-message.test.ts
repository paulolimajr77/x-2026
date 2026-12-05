import { describe, expect, it } from 'vitest'
import { chargeMessage } from '@/lib/finance/charge-message'

const input = {
  firstName: 'Ana',
  clinicName: 'Clínica Alfa',
  amount: '1.250,00 €',
  dueDate: '10/03/2027',
}

describe('chargeMessage', () => {
  it('pt-BR: cumprimenta pelo nome e traz clínica, valor e vencimento', () => {
    const text = chargeMessage(input, 'pt-BR')
    expect(text).toContain('Ana')
    expect(text).toContain('Clínica Alfa')
    expect(text).toContain('1.250,00 €')
    expect(text).toContain('10/03/2027')
  })

  it('pt-PT: texto próprio do idioma, com os mesmos dados', () => {
    const text = chargeMessage(input, 'pt-PT')
    expect(text).toContain('Ana')
    expect(text).toContain('Clínica Alfa')
    expect(text).toContain('1.250,00 €')
    expect(text).toContain('10/03/2027')
    expect(text).not.toBe(chargeMessage(input, 'pt-BR'))
  })

  it('nunca leva a descrição nem o serviço (dado de saúde fora da mensagem)', () => {
    // A entrada só aceita os quatro campos; o que mais vier (descrição, serviço) é ignorado.
    const extra = {
      ...input,
      description: 'Fisioterapia do joelho',
      service: 'Pilates clínico',
    }
    for (const locale of ['pt-BR', 'pt-PT'] as const) {
      const text = chargeMessage(extra, locale)
      expect(text).not.toContain('Fisioterapia')
      expect(text).not.toContain('Pilates')
      expect(text).not.toContain('{')
    }
  })

  it('não deixa marcador sem preencher', () => {
    for (const locale of ['pt-BR', 'pt-PT'] as const) {
      expect(chargeMessage(input, locale)).not.toMatch(/[{}]/)
    }
  })
})
