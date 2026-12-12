// Sessão presa em STARTING: reinicia até MAX_RESTARTS vezes e depois desiste. Puro.
export const STARTING_LIMIT_MS = 5 * 60_000
export const MAX_RESTARTS = 3

export function evaluateStarting(input: {
  wahaStatus: string
  startingSince: Date | null
  restarts: number
  now: Date
}): { startingSince: Date | null; restarts: number; action: 'none' | 'restart' | 'fail' } {
  const { wahaStatus, startingSince, restarts, now } = input
  if (wahaStatus !== 'STARTING') return { startingSince: null, restarts: 0, action: 'none' }
  if (!startingSince) return { startingSince: now, restarts, action: 'none' }
  if (now.getTime() - startingSince.getTime() <= STARTING_LIMIT_MS) {
    return { startingSince, restarts, action: 'none' }
  }
  if (restarts >= MAX_RESTARTS) return { startingSince, restarts, action: 'fail' }
  return { startingSince: now, restarts: restarts + 1, action: 'restart' }
}
