// Saldo do pacote antes e depois de um atendimento passar a contar nele. Módulo puro.
import type { AppointmentStatus } from './slots'

export type PackageBalance = { remaining: number; scheduled: number; unscheduled: number }

/** O saldo do pacote antes e depois de um atendimento passar a contar nele. */
export function packageImpact(
  _balance: PackageBalance,
  _apptStatus: AppointmentStatus,
): { before: PackageBalance; after: PackageBalance } {
  throw new Error('not_implemented')
}
