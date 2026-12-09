// Guia "Configure sua clínica": ordem, destino e o que conta como feito (1.22).
import { describe, expect, it } from 'vitest'
import { SETUP_STEPS, setupProgress, type SetupFacts } from '@/lib/home/setup'

const NONE: SetupFacts = {
  profileComplete: false,
  importDone: false,
  hasPatient: false,
  hasAppointment: false,
  hasActiveService: false,
  hoursConfirmed: false,
  hasActiveRoom: false,
  activeLinks: 0,
  hasSale: false,
  hasManualEntry: false,
}

describe('SETUP_STEPS', () => {
  it('são dez passos, na ordem do pedido e com o destino de cada um', () => {
    expect(SETUP_STEPS.map((s) => s.key)).toEqual([
      'clinic_profile',
      'import',
      'first_patient',
      'first_appointment',
      'services',
      'hours',
      'rooms',
      'team',
      'first_sale',
      'income_expense',
    ])
    expect(SETUP_STEPS.map((s) => s.href)).toEqual([
      '/configuracoes',
      '/configuracoes/importar',
      '/pacientes',
      '/agenda',
      '/configuracoes/servicos',
      '/configuracoes/horarios',
      '/configuracoes/salas',
      '/configuracoes/equipe',
      '/vendas',
      '/financeiro/lancamentos',
    ])
  })
})

describe('setupProgress', () => {
  it('todos os fatos falsos: nenhum passo feito e dez passos', () => {
    const result = setupProgress(NONE)
    expect(result.done).toBe(0)
    expect(result.steps).toHaveLength(10)
    expect(result.steps.every((step) => !step.done)).toBe(true)
    expect(result.steps.map((step) => step.key)).toEqual(SETUP_STEPS.map((step) => step.key))
  })

  it('só sala e horário: dois feitos', () => {
    const result = setupProgress({ ...NONE, hoursConfirmed: true, hasActiveRoom: true })
    expect(result.done).toBe(2)
    expect(result.steps.filter((step) => step.done).map((step) => step.key)).toEqual([
      'hours',
      'rooms',
    ])
  })

  it('cada fato marca só o passo dele', () => {
    const result = setupProgress({
      ...NONE,
      profileComplete: true,
      importDone: true,
      hasPatient: true,
      hasAppointment: true,
      hasActiveService: true,
      activeLinks: 2,
      hasSale: true,
      hasManualEntry: true,
    })
    expect(result.done).toBe(8)
    expect(result.steps.filter((step) => !step.done).map((step) => step.key)).toEqual([
      'hours',
      'rooms',
    ])
  })

  it('equipe exige dois vínculos ativos ou convidados', () => {
    expect(setupProgress({ ...NONE, activeLinks: 1 }).done).toBe(0)
    const result = setupProgress({ ...NONE, activeLinks: 2 })
    expect(result.done).toBe(1)
    expect(result.steps.find((step) => step.key === 'team')?.done).toBe(true)
  })
})
