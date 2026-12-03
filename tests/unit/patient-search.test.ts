import { describe, expect, it } from 'vitest'
import { patientSearchFilter } from '@/lib/patients/search'

describe('busca da lista de pacientes', () => {
  it('números procuram no telefone, sem a pontuação', () => {
    expect(patientSearchFilter('912 345')).toEqual({ column: 'phone_e164', pattern: '%912345%' })
    expect(patientSearchFilter('(11) 9612')).toEqual({ column: 'phone_e164', pattern: '%119612%' })
  })

  it('com @ procura no e-mail; o resto no nome', () => {
    expect(patientSearchFilter('ana@ex')).toEqual({ column: 'email', pattern: '%ana@ex%' })
    expect(patientSearchFilter('  Maria ')).toEqual({ column: 'full_name', pattern: '%Maria%' })
  })

  it('curinga digitado vale como texto', () => {
    expect(patientSearchFilter('100%_*')?.pattern).toBe('%100\\%\\_\\*%')
  })

  it('vazio não filtra', () => {
    expect(patientSearchFilter('   ')).toBeNull()
  })
})
