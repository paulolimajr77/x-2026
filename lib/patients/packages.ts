// Saldo dos pacotes e planos na ficha do paciente. Módulo puro: serve à tela e aos testes.

export type SaleBalance = {
  id: string
  service: string
  quantity: number
  remaining: number
  done: number
  scheduled: number
  validUntil: string | null
}

/** Ativo = ainda tem saldo e não venceu (o dia da validade ainda vale). */
export function activePackages(sales: readonly SaleBalance[], today: string) {
  const items = sales
    .filter((s) => s.remaining > 0 && (!s.validUntil || s.validUntil >= today))
    .map((s) => ({ ...s, unscheduled: Math.max(s.remaining - s.scheduled, 0) }))
  const sum = (pick: (s: (typeof items)[number]) => number) =>
    items.reduce((total, s) => total + pick(s), 0)
  return {
    items,
    remaining: sum((s) => s.remaining),
    quantity: sum((s) => s.quantity),
    scheduled: sum((s) => s.scheduled),
    unscheduled: sum((s) => s.unscheduled),
  }
}

/** Dias civis entre duas datas AAAA-MM-DD. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}
