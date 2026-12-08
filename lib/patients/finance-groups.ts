// Aba Financeiro da ficha do paciente: as faixas da tela (Vencidas, A vencer, Pagas) e o rótulo
// de cada linha. Módulo puro: recebe as linhas já lidas da página e o dia civil da clínica.
import { dueLabel } from '@/lib/finance/due-label'

export const FINANCE_GROUP_KEYS = ['overdue', 'upcoming', 'paid'] as const
export type FinanceGroupKey = (typeof FINANCE_GROUP_KEYS)[number]

export type FinanceEntryRow = {
  id: string
  /** Descrição do lançamento, em texto puro. */
  description: string
  /** Valor já formatado com a moeda da clínica. */
  amount: string
  /** Vencimento como dia civil ('AAAA-MM-DD'), no fuso da clínica. */
  dueDate: string
  /** O vencimento já formatado para a tela ('dd/mm/aaaa'). */
  due: string
  /** Recebimento já formatado para a tela ('dd/mm/aaaa'); null quando não está pago. */
  paidOn: string | null
  status: 'pending' | 'paid' | 'cancelled'
  /** Atendimento avulso: tem atendimento e não tem venda. */
  single: boolean
}

export type FinanceGroup = { key: FinanceGroupKey; rows: FinanceEntryRow[] }

/** Dias de atraso de um lançamento pendente; null quando não venceu (ou a data não existe). */
function lateDays(row: FinanceEntryRow, today: string): number | null {
  if (row.status !== 'pending') return null
  try {
    const label = dueLabel(row.dueDate, today)
    return label.kind === 'overdue' ? label.days : null
  } catch {
    // Data que não existe no calendário não vira "vencida": fica a vencer, com o texto cru.
    return null
  }
}

function groupOf(row: FinanceEntryRow, today: string): FinanceGroupKey {
  // Pago (e cancelado, que já não cobra) fica com o que foi resolvido, nunca em Vencidas.
  if (row.status !== 'pending') return 'paid'
  return lateDays(row, today) === null ? 'upcoming' : 'overdue'
}

/** Faixas na ordem da tela (Vencidas, A vencer, Pagas), sem faixa vazia. */
export function groupFinanceRows(rows: readonly FinanceEntryRow[], today: string): FinanceGroup[] {
  const byKey = new Map<FinanceGroupKey, FinanceEntryRow[]>()
  for (const row of rows) {
    const key = groupOf(row, today)
    const list = byKey.get(key)
    if (list) list.push(row)
    else byKey.set(key, [row])
  }
  return FINANCE_GROUP_KEYS.flatMap((key) => {
    const list = byKey.get(key)
    return list ? [{ key, rows: list }] : []
  })
}

export type FinanceLineLabel =
  | { kind: 'overdue'; days: number }
  | { kind: 'received'; date: string }
  | { kind: 'due'; date: string }

/**
 * O que a linha mostra embaixo da descrição: "Vencido há N dias" (vencida), "Recebido em data"
 * (paga) ou o vencimento. A data de recebimento já chega formatada pela página.
 */
export function financeLineLabel(row: FinanceEntryRow, today: string): FinanceLineLabel {
  if (row.status === 'paid') return { kind: 'received', date: row.paidOn ?? row.dueDate }
  const days = lateDays(row, today)
  if (days !== null) return { kind: 'overdue', days }
  return { kind: 'due', date: row.dueDate }
}
