// Vigia dos números de WhatsApp: a cada 30 s confere as sessões no WAHA e a saúde do envio.
import { setTimeout as sleep } from 'node:timers/promises'
import { healthTick, type HoldReason } from '@/lib/channels/circuit'
import { reconcileSessions } from '@/lib/channels/session-reconciler'
import { runtimeClient, runtimeProxy, updateChannelHealth } from '@/lib/supabase/waha-admin'
import type { AppSupabaseClient } from '@/lib/supabase/types'

const EVERY_MS = 30_000

function ok<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw new Error('channel_db_error')
  return res.data
}

export async function watchChannelsOnce(
  db: AppSupabaseClient,
  log: (entry: object) => void,
  signal?: AbortSignal,
): Promise<void> {
  const channels = ok(await db.rpc('channel_runtime_list')) ?? []
  await reconcileSessions(
    {
      client: runtimeClient,
      proxy: runtimeProxy,
      claim: async (p_channel_id, p_min_seconds) =>
        ok(await db.rpc('claim_channel_restart', { p_channel_id, p_min_seconds })) === true,
      // `as string`: o banco aceita nulo (limpa a marca), o tipo gerado não sabe.
      restrict: async (p_channel_id, code) => {
        ok(
          await db.rpc('set_channel_restriction', {
            p_channel_id,
            p_code: code as string,
          }),
        )
      },
      update: updateChannelHealth,
    },
    channels,
    { log, signal },
  )
  await healthTick(
    {
      rates: async (p_channel_id, p_window_ms) =>
        ok(await db.rpc('channel_health_rates', { p_channel_id, p_window_ms }))![0]!,
      setHealth: async (p_channel_id, reason: HoldReason | null, p_cooldown_ms) => {
        ok(
          await db.rpc('set_channel_health', {
            p_channel_id,
            p_reason: reason as string,
            p_cooldown_ms,
          }),
        )
      },
    },
    channels,
    { log },
  )
}

export async function runChannelWatch(
  db: AppSupabaseClient,
  signal: AbortSignal,
  onBeat: () => void = () => {},
): Promise<void> {
  const log = (entry: object) => process.stdout.write(`${JSON.stringify(entry)}\n`)
  while (!signal.aborted) {
    onBeat()
    // Nada daqui pode derrubar o processo: ele também envia as mensagens.
    await watchChannelsOnce(db, log, signal).catch(() => log({ event: 'channel_watch_failed' }))
    // O aborto rejeita a espera: é o desligamento.
    await sleep(EVERY_MS, undefined, { signal, ref: false }).catch(() => {})
  }
}
