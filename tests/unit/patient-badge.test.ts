import { describe, expect, it } from 'vitest'
import { patientBadge } from '@/lib/patients/badge'

describe('selo da situação do paciente (um só, por prioridade)', () => {
  it('inativo vence tudo, inclusive cobrança vencida e retorno', () => {
    expect(patientBadge({ status: 'inactive', hasOverdue: true, needsReturn: true })).toBe(
      'inactive',
    )
    expect(patientBadge({ status: 'inactive', hasOverdue: null, needsReturn: false })).toBe(
      'inactive',
    )
  })

  it('vencido vence o retorno', () => {
    expect(patientBadge({ status: 'active', hasOverdue: true, needsReturn: true })).toBe('overdue')
    expect(patientBadge({ status: 'active', hasOverdue: true, needsReturn: false })).toBe('overdue')
  })

  it('sem vencido, quem precisa voltar aparece como retorno', () => {
    expect(patientBadge({ status: 'active', hasOverdue: false, needsReturn: true })).toBe('return')
  })

  it('sem nada pendente é ativo', () => {
    expect(patientBadge({ status: 'active', hasOverdue: false, needsReturn: false })).toBe('active')
  })

  it('sem permissão de ver o financeiro (null) cai para retorno ou ativo', () => {
    expect(patientBadge({ status: 'active', hasOverdue: null, needsReturn: true })).toBe('return')
    expect(patientBadge({ status: 'active', hasOverdue: null, needsReturn: false })).toBe('active')
  })
})
