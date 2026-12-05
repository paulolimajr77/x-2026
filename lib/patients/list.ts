// Parâmetros da lista completa de pacientes (o que vem da URL) e os links que a tela monta.
// Módulo puro: serve à tela e aos testes.

export const PATIENT_FILTERS = [
  'active',
  'inactive',
  'with_appointments',
  'without_appointments',
  'need_return',
  'new_this_month',
] as const

export type PatientFilter = (typeof PATIENT_FILTERS)[number]

export type PatientListState = { q: string; filter: PatientFilter; page: number }

export function parseListParams(
  _params: Record<string, string | string[] | undefined>,
): PatientListState {
  throw new Error('not_implemented')
}

export function listHref(_state: PatientListState): string {
  throw new Error('not_implemented')
}

export function sessionsPercent(
  _remaining: number | null,
  _total: number | null,
): number | null {
  throw new Error('not_implemented')
}
