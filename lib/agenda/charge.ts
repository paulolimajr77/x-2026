// Qual venda o agendamento deve sugerir para cobrir o atendimento. Módulo puro: só lê as opções.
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

/** O fim da opção: o período do plano ou a validade do pacote. */
function endOf(option: ChargeOption): string | null {
  return option.kind === 'plan' ? option.periodEnd : option.validUntil
}

/** Compara fins: quem termina antes vem primeiro e o fim nulo fica depois de qualquer data. */
function compareEnds(a: string | null, b: string | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a < b ? -1 : 1
}

/** A venda que o agendamento deve sugerir; null = nada pré-marcado. */
export function suggestedCharge(options: ChargeOption[]): ChargeOption | null {
  let best: ChargeOption | null = null
  let bestEnd: string | null = null

  for (const option of options) {
    if (option.unscheduled <= 0) continue
    const end = endOf(option)
    if (best === null) {
      best = option
      bestEnd = end
      continue
    }
    const byEnd = compareEnds(end, bestEnd)
    if (byEnd < 0) {
      best = option
      bestEnd = end
      continue
    }
    if (byEnd > 0) continue
    if (option.soldOn < best.soldOn) {
      best = option
      bestEnd = end
      continue
    }
    if (option.soldOn > best.soldOn) continue
    if (option.saleId < best.saleId) {
      best = option
      bestEnd = end
    }
  }

  return best
}
