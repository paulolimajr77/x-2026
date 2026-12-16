// Vigia das sessões (porte de lib/channels/session-reconciler.ts do Deskcomm): compara o que o
// banco mostra com o que o WAHA diz, religa a sessão parada, reinicia a presa em STARTING até
// desistir e marca a restrição do número. Um pedido de sessões por servidor. A fila de envio não
// precisa de resgate aqui: o send_message é job e se adia sozinho.
import type { Database } from '@/lib/supabase/types'
import { SESSION_STATES } from './adapters/waha'
import { configComProxy, proxyConfereNaConfig, type ProxyDeSaida } from './proxy/proxy-de-saida'
import { lerRestricaoDoNumero } from './restricao-do-numero'
import { decidirStartingPreso, INTERVALO_ENTRE_RESTARTS_MS } from './starting-preso'
import { phoneFromJid, type createWahaClient, type WahaSessionState } from './waha-client'

export type VigiaChannel =
  Database['public']['Functions']['channel_runtime_list']['Returns'][number]

export type ChannelFields = Partial<{
  status: string
  phone_e164: string | null
  starting_since: string | null
  health_restarts: number
  last_status_at: string
}>

type Client = Pick<
  ReturnType<typeof createWahaClient>,
  'listSessions' | 'start' | 'restart' | 'updateSessionConfig'
>

export type VigiaDeps = {
  client: (channel: VigiaChannel) => Client
  proxy: (channel: VigiaChannel) => ProxyDeSaida | null
  /** true = este processo ganhou a vez de reiniciar o canal (no máximo um a cada N segundos). */
  claim: (channelId: string, minSeconds: number) => Promise<boolean>
  restrict: (channelId: string, code: '463' | '475' | null) => Promise<void>
  update: (channelId: string, fields: ChannelFields) => Promise<void>
}

/** Com o número restrito a marca se renova antes das 24 h em que ela caducaria sozinha. */
const REFRESH_RESTRICTION_MS = 3_600_000

async function reconcileChannel(
  deps: VigiaDeps,
  channel: VigiaChannel,
  session: WahaSessionState | null,
  now: number,
) {
  const state = session?.status.startsWith('PASSKEY_') ? 'SCAN_QR_CODE' : session?.status
  let status = state ? (SESSION_STATES[state] ?? 'connecting') : 'disconnected'
  let since: number | null = null
  let restarts = 0
  // O pedido ao WAHA que falhar não impede de gravar o que foi visto (e segurar os envios).
  let failure: unknown
  const act = (work: () => Promise<void>) =>
    work().catch((error: unknown) => {
      failure = error
    })
  const claim = () => deps.claim(channel.channel_id, INTERVALO_ENTRE_RESTARTS_MS / 1000)

  if (session && state === 'STARTING') {
    since = channel.starting_since ? Date.parse(channel.starting_since) : null
    restarts = channel.health_restarts
    const decision = decidirStartingPreso({
      msNoStatus: since === null ? null : now - since,
      estado: { tentativas: restarts, ultimoRestartEm: restarts > 0 ? since : null },
      agoraMs: now,
    })
    since ??= now
    if (decision.acao === 'esgotado') status = 'error'
    else if (decision.acao === 'reiniciar' && (await claim())) {
      await act(async () => {
        await deps.client(channel).restart(session.name)
        since = now
        restarts = decision.tentativas
      })
    }
  } else if (session && state === 'STOPPED' && (await claim())) {
    await act(async () => {
      const client = deps.client(channel)
      const proxy = deps.proxy(channel)
      // Parada é a hora de acertar o proxy: trocar a config com a sessão no ar a reinicia.
      if (!proxyConfereNaConfig(session.config, proxy)) {
        await client.updateSessionConfig(session.name, configComProxy(session.config, proxy))
      }
      await client.start(session.name)
      status = 'connecting'
    })
  } else if (session?.me && state === 'WORKING') {
    const { codigo, semMedida } = lerRestricaoDoNumero(session.me)
    const markedAt = channel.restricted_at ? Date.parse(channel.restricted_at) : null
    if (codigo && (markedAt === null || now - markedAt >= REFRESH_RESTRICTION_MS)) {
      await deps.restrict(channel.channel_id, codigo)
    } else if (!codigo && !semMedida && markedAt !== null) {
      await deps.restrict(channel.channel_id, null)
    }
  }

  const fields: ChannelFields = {}
  if (status !== channel.status) {
    fields.status = status
    fields.last_status_at = new Date(now).toISOString()
  }
  const phone = phoneFromJid(session?.me?.id)
  if (phone && phone !== channel.phone_e164) fields.phone_e164 = phone
  const before = channel.starting_since ? Date.parse(channel.starting_since) : null
  if (since !== before) {
    fields.starting_since = since === null ? null : new Date(since).toISOString()
  }
  if (restarts !== channel.health_restarts) fields.health_restarts = restarts
  if (Object.keys(fields).length) await deps.update(channel.channel_id, fields)
  if (failure) throw failure
}

export async function reconcileSessions(
  deps: VigiaDeps,
  channels: VigiaChannel[],
  options: { log: (entry: object) => void; signal?: AbortSignal; now?: number },
): Promise<void> {
  const { log, signal, now = Date.now() } = options
  const servers = new Map<string, VigiaChannel[]>()
  for (const c of channels) servers.set(c.server_id, [...(servers.get(c.server_id) ?? []), c])

  for (const [serverId, group] of servers) {
    if (signal?.aborted) return
    let sessions: Map<string, WahaSessionState> | null = null
    try {
      const list = await deps.client(group[0]!).listSessions()
      sessions = new Map(list.map((s) => [s.name, s]))
    } catch {
      log({ event: 'waha_unreachable', server_id: serverId })
    }
    for (const channel of group) {
      if (signal?.aborted) return
      // Servidor mudo: quem parecia no ar deixa de parecer; o resto fica como está.
      const work = sessions
        ? reconcileChannel(deps, channel, sessions.get(channel.session) ?? null, now)
        : channel.status === 'connected' || channel.status === 'connecting'
          ? deps.update(channel.channel_id, {
              status: 'disconnected',
              last_status_at: new Date(now).toISOString(),
            })
          : Promise.resolve()
      await work.catch(() =>
        log({ event: 'channel_reconcile_failed', channel_id: channel.channel_id }),
      )
    }
  }
}
