// O selo da situação na lista de pacientes: um só por paciente, por prioridade
// (Inativo > Vencido > Retorno > Ativo). Módulo puro.

export type PatientBadge = 'inactive' | 'overdue' | 'return' | 'active'

export function patientBadge({
  status,
  hasOverdue,
  needsReturn,
}: {
  status: 'active' | 'inactive'
  /** null = quem vê não tem patients.finance_view: nunca vira "Vencido". */
  hasOverdue: boolean | null
  needsReturn: boolean
}): PatientBadge {
  if (status === 'inactive') return 'inactive'
  if (hasOverdue) return 'overdue'
  return needsReturn ? 'return' : 'active'
}
