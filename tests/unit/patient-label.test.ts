// Rótulo de paciente a partir da linha gravada: nome, nome preferido e os 4 últimos dígitos.
import { describe, expect, it } from 'vitest'
import { toPatientLabel } from '@/lib/patients/schema'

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
