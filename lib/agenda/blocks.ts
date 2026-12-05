// Repetição de bloqueio de agenda (tarefa 1.17). Módulo puro (sem servidor, sem estado).
// 'AAAA-MM-DD' é dia civil; 'HH:MM' é hora local da clínica; o resultado sai em instantes (UTC).

export const MAX_BLOCK_OCCURRENCES = 366

export type BlockRepetition = {
  /** Dias da semana ISO: 1 = segunda … 7 = domingo. */
  weekdays: number[]
  /** 'HH:MM', hora local da clínica. */
  from: string
  to: string
  /** 'AAAA-MM-DD', os dois incluídos. */
  startDate: string
  endDate: string
}

/** Quantos dias do período caem num dos dias da semana. Não depende do fuso. */
export function countBlockOccurrences(r: BlockRepetition): number {
  throw new Error('not_implemented')
}

/** As ocorrências em instantes (UTC), em ordem de início. */
export function expandBlockRepetition(
  r: BlockRepetition,
  tz: string,
): { startsAt: Date; endsAt: Date }[] {
  throw new Error('not_implemented')
}
