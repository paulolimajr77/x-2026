// Planos e pacotes acabando: avisa a recepção na janela de 14 dias antes/depois.
export type EndingInput = {
  kind: 'package' | 'plan'
  cancelled: boolean
  periodEnd: string | null // 'AAAA-MM-DD', só plano
  validUntil: string | null // 'AAAA-MM-DD', só pacote
  remaining: number // sessões restantes
}

export function isEnding(sale: EndingInput, todayISO: string, hasNewerSale: boolean): boolean {
  throw new Error('not_implemented')
}
