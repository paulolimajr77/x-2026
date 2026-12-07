// Planos e pacotes acabando: avisa a recepção na janela de 14 dias antes/depois.
export type EndingInput = {
  kind: 'package' | 'plan'
  cancelled: boolean
  periodEnd: string | null // 'AAAA-MM-DD', só plano
  validUntil: string | null // 'AAAA-MM-DD', só pacote
  remaining: number // sessões restantes
  /** 'AAAA-MM-DD' da última sessão usada (Realizado ou Falta); só pacote. */
  lastUsedOn: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000
const WINDOW_DAYS = 14
/** Pacote todo usado sai da lista de "acabando" depois deste tempo sem sessão. */
const FULLY_USED_EXIT_DAYS = 60

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/

// O dia civil como número de dias desde 1970-01-01; null se mal formado ou inexistente.
function civilDay(dayISO: string): number | null {
  const match = ISO_DAY.exec(dayISO)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const date = Number(match[3])
  const stamp = new Date(0)
  stamp.setUTCFullYear(year, month - 1, date)
  stamp.setUTCHours(0, 0, 0, 0)
  if (
    stamp.getUTCFullYear() !== year ||
    stamp.getUTCMonth() !== month - 1 ||
    stamp.getUTCDate() !== date
  ) {
    return null
  }
  return stamp.getTime() / DAY_MS
}

const inWindow = (day: number | null, from: number, to: number) =>
  day !== null && day >= from && day <= to

export function isEnding(sale: EndingInput, todayISO: string, hasNewerSale: boolean): boolean {
  const today = civilDay(todayISO)
  if (today === null) throw new RangeError('invalid_day')
  if (sale.cancelled || hasNewerSale) return false
  const from = today - WINDOW_DAYS
  const to = today + WINDOW_DAYS
  if (sale.kind === 'plan') {
    return inWindow(sale.periodEnd === null ? null : civilDay(sale.periodEnd), from, to)
  }
  // Pacote todo usado: 60 dias depois da última sessão (Realizado ou Falta) sai da lista. A
  // validade não o segura; uma venda nova do mesmo serviço já o tirou acima (hasNewerSale).
  if (sale.remaining === 0 && sale.lastUsedOn !== null) {
    const lastUsed = civilDay(sale.lastUsedOn)
    if (lastUsed !== null && today - lastUsed >= FULLY_USED_EXIT_DAYS) return false
  }
  if (inWindow(sale.validUntil === null ? null : civilDay(sale.validUntil), from, to)) return true
  return Number.isInteger(sale.remaining) && sale.remaining >= 0 && sale.remaining <= 1
}
