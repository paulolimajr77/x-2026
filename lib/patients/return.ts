// Faixas de retorno de pacientes: quantos dias desde a última visita e a fila de reativação.
export type ReturnBucket = '0_30' | '30_60' | '60_90' | '90_plus' | 'inactive'

export function returnBucket(
  daysSince: number | null,
  status: 'active' | 'inactive',
): ReturnBucket | null {
  throw new Error('not_implemented')
}

export type ReturnCounts = {
  queue: number
  '90_plus': number
  '60_90': number
  '30_60': number
  '0_30': number
  inactive: number
}

export function returnCounts(buckets: readonly (ReturnBucket | null)[]): ReturnCounts {
  throw new Error('not_implemented')
}
