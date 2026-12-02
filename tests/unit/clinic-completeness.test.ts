import { describe, expect, it } from 'vitest'
import { emptyClinicProfile, missingProfileFields, type ClinicProfile } from '@/lib/clinic/profile'

const complete = (over: Partial<ClinicProfile> = {}): ClinicProfile => ({
  ...emptyClinicProfile('00000000-0000-4000-8000-000000000001'),
  legal_name: 'Clínica Exemplo, Lda',
  tax_id: '501964843',
  email: 'contacto@exemplo.pt',
  phone_e164: '+351912345678',
  postal_code: '1000-001',
  city: 'Lisboa',
  street: 'Rua Exemplo',
  street_number: '10',
  ...over,
})

describe('missingProfileFields', () => {
  it('perfil vazio: os 5 campos', () => {
    const p = emptyClinicProfile('00000000-0000-4000-8000-000000000001')
    expect(missingProfileFields(p, 'PT')).toEqual([
      'legal_name',
      'tax_id',
      'email',
      'phone',
      'address',
    ])
  })

  it('perfil completo: nada falta', () => {
    expect(missingProfileFields(complete(), 'PT')).toEqual([])
  })

  it('só sem número do endereço: address', () => {
    expect(missingProfileFields(complete({ street_number: null }), 'PT')).toEqual(['address'])
    expect(missingProfileFields(complete({ street_number: '   ' }), 'PT')).toEqual(['address'])
  })

  it('cada parte do endereço é exigida', () => {
    expect(missingProfileFields(complete({ postal_code: null }), 'PT')).toEqual(['address'])
    expect(missingProfileFields(complete({ city: null }), 'PT')).toEqual(['address'])
    expect(missingProfileFields(complete({ street: null }), 'PT')).toEqual(['address'])
  })

  it('código postal que não é do país não conta como endereço completo', () => {
    expect(missingProfileFields(complete({ postal_code: '01310-100' }), 'PT')).toEqual(['address'])
    expect(missingProfileFields(complete({ postal_code: '01310-100' }), 'BR')).toEqual([])
  })

  it('texto só com espaços conta como vazio', () => {
    expect(missingProfileFields(complete({ legal_name: '  ', email: '' }), 'PT')).toEqual([
      'legal_name',
      'email',
    ])
  })
})
