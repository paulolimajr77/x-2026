// SÓ SERVIDOR. O que o WAHA precisa do banco com a chave de serviço: chave do servidor, segredo do
// canal, saúde e webhook. Quem chama das telas confere ANTES, com a sessão, a permissão e o canal.
import 'server-only'
import { lerProxyGravado } from '@/lib/channels/proxy/proxy-de-saida'
import { createWahaClient } from '@/lib/channels/waha-client'
import { decryptSecret, encryptSecret } from '@/lib/crypto/aes-gcm'
import { createSupabaseAdminClient } from './admin'
import type { Database } from './types'

/** Nunca o texto do erro do banco. */
function check<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw new Error('waha_db_error')
  return res.data
}

const masterKey = () => process.env.APP_ENCRYPTION_KEY ?? ''

/** null = o canal não é WAHA ou ficou sem servidor. */
export async function loadWahaRuntime(channelId: string, timeoutMs?: number) {
  const rows = check(
    await createSupabaseAdminClient(timeoutMs).rpc('waha_channel_runtime', {
      p_channel_id: channelId,
    }),
  )
  const row = rows?.[0]
  if (!row) return null
  return {
    organizationId: row.organization_id,
    session: row.session,
    baseUrl: row.base_url,
    apiKey: decryptSecret(row.api_key_ciphertext, masterKey(), `waha:${row.server_id}`),
  }
}

type RuntimeRow = Database['public']['Functions']['channel_runtime_list']['Returns'][number]

/** O canal com o servidor e o proxy que valem para ele; null = desligado ou sem servidor. */
export async function loadChannelRuntime(channelId: string) {
  const rows = check(
    await createSupabaseAdminClient().rpc('channel_runtime_list', { p_channel_id: channelId }),
  )
  return rows?.[0] ?? null
}

/** A vez de reiniciar o número: no máximo um pedido a cada `minSeconds`, por tela ou vigia. */
export async function claimChannelRestart(channelId: string, minSeconds: number) {
  return (
    check(
      await createSupabaseAdminClient().rpc('claim_channel_restart', {
        p_channel_id: channelId,
        p_min_seconds: minSeconds,
      }),
    ) === true
  )
}

export const runtimeClient = (row: RuntimeRow) =>
  createWahaClient({
    baseUrl: row.base_url,
    apiKey: decryptSecret(row.api_key_ciphertext, masterKey(), `waha:${row.server_id}`),
  })

export const runtimeProxy = (row: RuntimeRow) =>
  lerProxyGravado(row.proxy, (cipher) => decryptSecret(cipher, masterKey(), row.proxy_context))

/** Endereço e chave GRAVADOS de um servidor (tela da plataforma, depois de requirePlatformAdmin). */
export async function loadWahaServerRuntime(serverId: string) {
  const rows = check(
    await createSupabaseAdminClient().rpc('waha_server_runtime', { p_server_id: serverId }),
  )
  const row = rows?.[0]
  if (!row) return null
  return {
    baseUrl: row.base_url,
    apiKey: decryptSecret(row.api_key_ciphertext, masterKey(), `waha:${serverId}`),
  }
}

export async function saveChannelSecret(channelId: string, orgId: string, plain: string) {
  check(
    await createSupabaseAdminClient().rpc('set_channel_secret', {
      p_channel_id: channelId,
      p_ciphertext: encryptSecret(plain, masterKey(), `channel:${orgId}:${channelId}`),
    }),
  )
}

export async function abortWahaChannel(channelId: string) {
  check(await createSupabaseAdminClient().rpc('abort_waha_channel', { p_channel_id: channelId }))
}

export async function webhookContext(tokenHash: string) {
  const rows = check(
    await createSupabaseAdminClient().rpc('waha_webhook_context', { p_token_hash: tokenHash }),
  )
  const row = rows?.[0]
  return row ? { channelId: row.channel_id, signsWebhooks: row.signs_webhooks } : null
}

export async function noteWahaWebhook(channelId: string, signed: boolean) {
  check(
    await createSupabaseAdminClient().rpc('note_waha_webhook', {
      p_channel_id: channelId,
      p_signed: signed,
    }),
  )
}

/** Canal desligado nunca volta por aqui. */
export async function updateChannelHealth(
  channelId: string,
  fields: Pick<
    Database['public']['Tables']['channels']['Update'],
    'status' | 'phone_e164' | 'last_status_at' | 'starting_since' | 'health_restarts'
  >,
) {
  check(
    await createSupabaseAdminClient()
      .from('channels')
      .update(fields)
      .eq('id', channelId)
      .neq('status', 'disabled'),
  )
}
