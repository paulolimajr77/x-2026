// Rótulo de paciente a partir da linha gravada: nome, nome preferido e os 4 últimos dígitos.
// E os dados do responsável que viram faturação.
import { describe, expect, it } from 'vitest'
import { billingFromResponsible, toPatientLabel } from '@/lib/patients/schema'

describe('toPatientLabel', () => {
  it('guarda os últimos quatro dígitos do telefone', () => {
    expect(
      toPatientLabel({
        id: 'p1',
        full_name: 'Sandra',
        preferred_name: null,
        phone_e164: '+351912345678',
      }),
    ).toEqual({ id: 'p1', full_name: 'Sandra', preferred_name: null, phone_last4: '5678' })
  })

  it('mantém o nome preferido', () => {
    expect(
      toPatientLabel({
        id: 'p1',
        full_name: 'Sandra',
        preferred_name: 'Sandy',
        phone_e164: '+351912345678',
      }).preferred_name,
    ).toBe('Sandy')
  })

  it('sem telefone, sem final', () => {
    expect(
      toPatientLabel({ id: 'p1', full_name: 'Sandra', preferred_name: null, phone_e164: null })
        .phone_last4,
    ).toBeNull()
  })
})

describe('billingFromResponsible', () => {
  it('leva os dados completos para a faturação', () => {
    expect(
      billingFromResponsible({
        full_name: 'Sandra Lima',
        tax_id: '123456789',
        birth_date: '1985-04-02',
        phone_e164: '+351912345678',
        email: 'sandra@exemplo.pt',
      }),
    ).toEqual({
      billing_name: 'Sandra Lima',
      billing_tax_id: '123456789',
      billing_birth_date: '1985-04-02',
      billing_phone: '+351912345678',
      billing_email: 'sandra@exemplo.pt',
    })
  })

  it('só com o nome, os demais campos ficam vazios', () => {
    expect(
      billingFromResponsible({
        full_name: 'Sandra Lima',
        tax_id: null,
        birth_date: null,
        phone_e164: null,
        email: null,
      }),
    ).toEqual({
      billing_name: 'Sandra Lima',
      billing_tax_id: '',
      billing_birth_date: '',
      billing_phone: '',
      billing_email: '',
    })
  })
})
