// Prazo do traço do turno: de hora em hora apaga, em lotes, o que passou do prazo (função do banco).
import { setTimeout as sleep } from 'node:timers/promises'
import type { AppSupabaseClient } from '@/lib/supabase/types'

const EVERY_MS = 3_600_000
const BATCH = 1000

export async function runTracePurge(db: AppSupabaseClient, signal: AbortSignal): Promise<void> {
  const log = (entry: object) => process.stdout.write(`${JSON.stringify(entry)}\n`)
  while (!signal.aborted) {
    try {
      // Lote cheio: ainda pode haver mais.
      for (let n = BATCH; n === BATCH && !signal.aborted;) {
        const { data, error } = await db.rpc('purge_agent_turn_traces', { p_limit: BATCH })
        if (error) throw error
        n = data
      }
    } catch {
      // Nada daqui pode derrubar o processo: ele também envia as mensagens.
      log({ event: 'trace_purge_failed' })
    }
    await sleep(EVERY_MS, undefined, { signal, ref: false }).catch(() => {})
  }
}
