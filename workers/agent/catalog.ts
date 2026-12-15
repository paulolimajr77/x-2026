// Catálogo de modelos com preço (2.7p): ao subir e de hora em hora. syncStaleSources só busca a
// fonte parada há mais de 24 h; a que falhou tenta de novo na hora seguinte.
import { setTimeout as sleep } from 'node:timers/promises'
import { syncStaleSources } from '@/lib/ai/catalog-sync/run'
import { isFakeTransport } from '@/lib/ai/fake-model'
import type { AppSupabaseClient } from '@/lib/supabase/types'

const EVERY_MS = 3_600_000

export async function runCatalogSync(
  db: AppSupabaseClient,
  signal: AbortSignal,
  onBeat: () => void = () => {},
): Promise<void> {
  // Testes não saem na rede.
  if (isFakeTransport()) return
  const log = (entry: object) => process.stdout.write(`${JSON.stringify(entry)}\n`)
  while (!signal.aborted) {
    onBeat()
    // Nada daqui pode derrubar o processo: ele também envia as mensagens.
    await syncStaleSources(db, { log }).catch(() => log({ event: 'catalog_sync_failed' }))
    // O aborto rejeita a espera: é o desligamento.
    await sleep(EVERY_MS, undefined, { signal, ref: false }).catch(() => {})
  }
}
