// Qual venda o agendamento deve sugerir para cobrir o atendimento. Módulo puro.
export type ChargeOption = {
  saleId: string
  kind: 'package' | 'plan'
  quantity: number
  remaining: number
  /** Sessões ainda sem agendar. */
  unscheduled: number
  /** Validade do pacote ('AAAA-MM-DD'); null = não vence. */
  validUntil: string | null
  /** Fim do período do plano ('AAAA-MM-DD'); null no pacote. */
  periodEnd: string | null
  /** Dia da venda ('AAAA-MM-DD'). */
  soldOn: string
}

/** A venda que o agendamento deve sugerir; null = nada pré-marcado. */
export function suggestedCharge(_options: ChargeOption[]): ChargeOption | null {
  throw new Error('not_implemented')
}
