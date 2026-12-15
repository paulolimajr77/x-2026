// Subida e desligamento do worker (desligamento-no-prazo.ts e a conferência de esquema do
// main.ts do Deskcomm), fora do main.ts para terem teste.
import type { AppSupabaseClient } from '@/lib/supabase/types'

// Menos que o stop_grace_period do compose: sair antes de o Docker matar.
export const SHUTDOWN_MS = 90_000

/** O relógio arma no SINAL: cobre tudo o que o desligamento ainda for esperar. */
export function armShutdown(controller: AbortController, exit: (code: number) => void): void {
  setTimeout(() => exit(1), SHUTDOWN_MS).unref?.()
  controller.abort()
}

/**
 * O banco já tem a migration desta versão? `p_limit 0` não pega nada. Só "função não existe" conta:
 * banco ou PostgREST fora do ar não é esquema velho, os laços tentam de novo sozinhos.
 */
export async function hasSchema(client: AppSupabaseClient): Promise<boolean> {
  const { error } = await client.rpc('claim_due_cron', { p_limit: 0 })
  return error?.code !== 'PGRST202'
}
