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

/**
 * A opção Cortesia no Agendar e no Editar (1.32, dono 08/12): escolher exige "Marcar atendimento
 * como cortesia" (agenda.courtesy). Sem ela a opção some; a cortesia já gravada continua à vista,
 * marcada e só leitura (não some o que está gravado).
 */
export function courtesyChoice(input: {
  canCourtesy: boolean
  /** O atendimento já é cortesia (no Editar). */
  recorded: boolean
}): 'choose' | 'readOnly' | 'hidden' {
  if (input.canCourtesy) return 'choose'
  return input.recorded ? 'readOnly' : 'hidden'
}

/**
 * O servidor recusa passar para Cortesia sem a permissão. Manter a cortesia já gravada não é
 * mudança e passa (o banco confere o mesmo: app.appointments_courtesy_guard).
 */
export function courtesyRefused(input: {
  wanted: boolean
  recorded: boolean
  canCourtesy: boolean
}): boolean {
  return input.wanted && !input.recorded && !input.canCourtesy
}
