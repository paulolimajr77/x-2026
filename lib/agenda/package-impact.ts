// Saldo do pacote antes e depois de um atendimento passar a contar nele. Módulo puro.
import type { AppointmentStatus } from './slots'

export type PackageBalance = { remaining: number; scheduled: number; unscheduled: number }

const invalidBalance = () => new Error('invalid_balance')
const saleExhausted = () => new Error('sale_exhausted')

const isCount = (value: number) => Number.isInteger(value) && value >= 0

/** O saldo do pacote antes e depois de um atendimento passar a contar nele. */
export function packageImpact(
  balance: PackageBalance,
  apptStatus: AppointmentStatus,
): { before: PackageBalance; after: PackageBalance } {
  if (!isCount(balance.remaining) || !isCount(balance.scheduled) || !isCount(balance.unscheduled)) {
    throw invalidBalance()
  }

  const before: PackageBalance = {
    remaining: balance.remaining,
    scheduled: balance.scheduled,
    unscheduled: balance.unscheduled,
  }

  // Cancelado devolve o saldo intacto, mesmo sem sessão pendente.
  if (apptStatus === 'cancelled') {
    return { before, after: { ...before } }
  }
  if (before.unscheduled < 1) throw saleExhausted()

  // Agendado (e Aguardando pagamento) só separa a sessão; atendido e falta consomem o pacote.
  if (apptStatus === 'scheduled' || apptStatus === 'pending_payment') {
    return {
      before,
      after: {
        remaining: before.remaining,
        scheduled: before.scheduled + 1,
        unscheduled: before.unscheduled - 1,
      },
    }
  }
  return {
    before,
    after: {
      remaining: before.remaining - 1,
      scheduled: before.scheduled,
      unscheduled: before.unscheduled - 1,
    },
  }
}
