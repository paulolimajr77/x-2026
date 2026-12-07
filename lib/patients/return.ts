// Faixas de retorno de pacientes: quantos dias desde a última visita e a fila de reativação.
export type ReturnBucket = '0_30' | '30_60' | '60_90' | '90_plus' | 'inactive'

export function returnBucket(
  daysSince: number | null,
  status: 'active' | 'inactive',
): ReturnBucket | null {
  if (status === 'inactive') return 'inactive'
  if (daysSince === null || !Number.isInteger(daysSince) || daysSince < 0) return null
  if (daysSince < 30) return '0_30'
  if (daysSince < 60) return '30_60'
  if (daysSince < 90) return '60_90'
  return '90_plus'
}

export type ReturnCounts = {
  queue: number
  '90_plus': number
  '60_90': number
  '30_60': number
  '0_30': number
  inactive: number
  /** Quem tem pacote terminado (tarefa 1.20-a). */
  ended_package: number
}

export function returnCounts(buckets: readonly (ReturnBucket | null)[]): ReturnCounts {
  const counts: ReturnCounts = {
    queue: 0,
    '90_plus': 0,
    '60_90': 0,
    '30_60': 0,
    '0_30': 0,
    inactive: 0,
    ended_package: 0,
  }
  for (const bucket of buckets) {
    if (bucket === null) continue
    counts[bucket] += 1
  }
  counts.queue = counts['60_90'] + counts['90_plus']
  return counts
}
