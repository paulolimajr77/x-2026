// Selo de vencimento de um lançamento: quanto falta (ou quanto atrasou) em dias de calendário.
// Módulo puro. Datas são dias civis ('AAAA-MM-DD'), sem hora e sem fuso.
const DAY_MS = 86_400_000

export type DueLabel = { kind: 'overdue' | 'today' | 'soon' | 'date'; days: number }

/**
 * O dia civil como milissegundos em UTC (só para contar dias). Assim a conta não depende do fuso
 * nem do horário de verão da máquina. Data que não existe no calendário: Error.
 */
function civilDay(dayISO: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayISO)
  if (match) {
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const time = Date.UTC(year, month - 1, day)
    const date = new Date(time)
    if (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    ) {
      return time
    }
  }
  throw new Error('invalid_date')
}

/**
 * Vencido → atraso; hoje → zero; até 30 dias à frente → próximo; 31 dias ou mais → só a data.
 * `days` é sempre inteiro e nunca negativo.
 */
export function dueLabel(dueISO: string, todayISO: string): DueLabel {
  const difference = Math.round((civilDay(dueISO) - civilDay(todayISO)) / DAY_MS)
  if (difference < 0) return { kind: 'overdue', days: -difference }
  if (difference === 0) return { kind: 'today', days: 0 }
  return { kind: difference <= 30 ? 'soon' : 'date', days: difference }
}
