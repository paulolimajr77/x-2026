// "Renovar plano" (1.42): a venda nova começa no dia seguinte ao fim do plano, ou hoje se ele já
// acabou. Módulo puro.
import { addDaysTo } from '@/lib/finance/recurrence'

export type PlanRenewal = {
  /** A vigência do plano que acabou; nulo se a venda não a guarda. */
  months: number | null
  startDate: string
}

export function renewalStart(periodEnd: string | null, todayISO: string): string {
  return periodEnd !== null && periodEnd >= todayISO ? addDaysTo(periodEnd, 1) : todayISO
}
