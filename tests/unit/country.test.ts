import { describe, expect, it } from 'vitest'
import { getCountryConfig } from '@/lib/country'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

describe('configuração por país', () => {
  it('BR: moeda, idioma, fuso, documentos, telefone e CEP', () => {
    const br = getCountryConfig('BR')
    expect(br.currency).toBe('BRL')
    expect(br.defaultLocale).toBe('pt-BR')
    expect(br.defaultTimezone).toBe('America/Sao_Paulo')
    expect(br.taxIdKinds).toEqual(['cpf', 'cnpj'])
    expect(br.phonePrefix).toBe('+55')
    expect(br.postalCodePattern.test('01310-100')).toBe(true)
    expect(br.postalCodePattern.test('1310-100')).toBe(false)
  })

  it('PT: moeda, idioma, fuso, documento, telefone e código postal', () => {
    const pt = getCountryConfig('PT')
    expect(pt.currency).toBe('EUR')
    expect(pt.defaultLocale).toBe('pt-PT')
    expect(pt.defaultTimezone).toBe('Europe/Lisbon')
    expect(pt.taxIdKinds).toEqual(['nif'])
    expect(pt.phonePrefix).toBe('+351')
    expect(pt.postalCodePattern.test('1000-001')).toBe(true)
    expect(pt.postalCodePattern.test('01310-100')).toBe(false)
  })

  it('formas de pagamento por país', () => {
    const br = getCountryConfig('BR').paymentMethods
    const pt = getCountryConfig('PT').paymentMethods
    expect(pt).toContain('mbway')
    expect(pt).not.toContain('pix')
    expect(br).toContain('pix')
    expect(br).not.toContain('mbway')
    expect(br).toHaveLength(10)
    expect(pt).toHaveLength(8)
  })

  it('convênios iniciais', () => {
    const br = getCountryConfig('BR').insuranceStarterList
    expect(br).toHaveLength(16)
    expect(br).toContain('Unimed')
    expect(getCountryConfig('PT').insuranceStarterList).toEqual([
      'ADSE',
      'SNS',
      'Médis',
      'Multicare',
      'AdvanceCare',
      'Allianz Saúde',
      'Fidelidade',
      'Ageas Saúde',
    ])
  })

  it('toda forma de pagamento e todo feriado tem texto nos dois idiomas', () => {
    for (const c of ['BR', 'PT'] as const) {
      const cfg = getCountryConfig(c)
      for (const m of cfg.paymentMethods) {
        expect((ptBR.paymentMethods as Record<string, string>)[m], m).toBeTruthy()
        expect((ptPT.paymentMethods as Record<string, string>)[m], m).toBeTruthy()
      }
      for (const h of [...cfg.nationalHolidays(2027), ...cfg.suggestedHolidays(2027)]) {
        expect((ptBR.holidays as Record<string, string>)[h.key], h.key).toBeTruthy()
        expect((ptPT.holidays as Record<string, string>)[h.key], h.key).toBeTruthy()
      }
    }
  })
})
