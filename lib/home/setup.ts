// Guia "Configure sua clínica" (1.22): ordem, destino e o que conta como feito. Módulo puro:
// serve à tela e aos testes. Os fatos vêm de public.home_overview (bloco setup).
export const SETUP_STEPS = [
  { key: 'clinic_profile', href: '/configuracoes' },
  { key: 'import', href: '/configuracoes/importar' },
  { key: 'first_patient', href: '/pacientes' },
  { key: 'first_appointment', href: '/agenda' },
  { key: 'services', href: '/configuracoes/servicos' },
  { key: 'hours', href: '/configuracoes/horarios' },
  { key: 'rooms', href: '/configuracoes/salas' },
  { key: 'team', href: '/configuracoes/equipe' },
  { key: 'first_sale', href: '/vendas' },
  { key: 'income_expense', href: '/financeiro/lancamentos' },
] as const

export type SetupStepKey = (typeof SETUP_STEPS)[number]['key']

/** Os fatos do guia, como o banco os devolve (booleans) e a tela os usa. */
export type SetupFacts = {
  /** Nenhum dado obrigatório do perfil falta (missingProfileFields). */
  profileComplete: boolean
  /** Importação feita ou pulada. */
  importDone: boolean
  hasPatient: boolean
  hasAppointment: boolean
  hasActiveService: boolean
  hoursConfirmed: boolean
  hasActiveRoom: boolean
  /** Vínculos ativos ou convidados (o passo pede ≥ 2). */
  activeLinks: number
  hasSale: boolean
  /** Lançamento manual: sem appointment_id e sem sale_id. */
  hasManualEntry: boolean
}

export type SetupStep = { key: SetupStepKey; done: boolean; href: string }

const DONE: Record<SetupStepKey, (facts: SetupFacts) => boolean> = {
  clinic_profile: (f) => f.profileComplete,
  import: (f) => f.importDone,
  first_patient: (f) => f.hasPatient,
  first_appointment: (f) => f.hasAppointment,
  services: (f) => f.hasActiveService,
  hours: (f) => f.hoursConfirmed,
  rooms: (f) => f.hasActiveRoom,
  team: (f) => f.activeLinks >= 2,
  first_sale: (f) => f.hasSale,
  income_expense: (f) => f.hasManualEntry,
}

/** Os dez passos com o estado de cada um, na ordem de SETUP_STEPS. */
export function setupProgress(facts: SetupFacts): { steps: SetupStep[]; done: number } {
  const steps = SETUP_STEPS.map((step) => ({
    key: step.key,
    done: DONE[step.key](facts),
    href: step.href,
  }))
  return { steps, done: steps.filter((step) => step.done).length }
}
