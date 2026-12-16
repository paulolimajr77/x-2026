import type { ProxyView } from '@/components/admin/waha-proxy'
import { WahaServersForm } from '@/components/admin/waha-servers-form'
import { requirePlatformAdmin } from '@/lib/admin/guard'
import { createWahaClient, WahaError } from '@/lib/channels/waha-client'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const DEFAULT_WAHA_URL = 'http://clinic-ai-waha:3000'

// Sondagem sem chave do endereço padrão: qualquer resposta HTTP (até a recusa) é "no ar".
async function probeDefaultServer(): Promise<boolean> {
  const quick: typeof fetch = (url, init) =>
    fetch(url, { ...init, signal: AbortSignal.timeout(2_000) })
  try {
    await createWahaClient({ baseUrl: DEFAULT_WAHA_URL, apiKey: '' }, quick).ping()
    return true
  } catch (error) {
    return error instanceof WahaError && error.code.startsWith('waha_http_')
  }
}

/** Linha das funções de proxy (sem a senha); null = sem proxy gravado. */
function proxyView(row: {
  scheme: string | null
  server: string | null
  username: string | null
  has_password: boolean
  updated_at: string | null
}): ProxyView | null {
  if (!row.server) return null
  return {
    scheme: row.scheme ?? 'http',
    server: row.server,
    username: row.username ?? '',
    hasPassword: row.has_password,
    updatedAt: row.updated_at ?? '',
  }
}

// A tela só recebe o FINAL de cada chave: o texto cifrado não sai de platform_list_waha_servers.
export default async function AdminWahaPage() {
  await requirePlatformAdmin()
  const db = await createSupabaseServerClient()
  const { data, error } = await db.rpc('platform_list_waha_servers')
  if (error) {
    if (error.message === 'platform_admin_required') await requirePlatformAdmin()
    throw new Error(`Admin: falha em platform_list_waha_servers: ${error.message}`)
  }

  const [defaults, numbers] = await Promise.all([
    db.rpc('platform_waha_default_proxies'),
    db.rpc('platform_channel_proxies'),
  ])
  if (defaults.error || numbers.error) {
    throw new Error(`Admin: falha ao ler os proxies: ${(defaults.error ?? numbers.error)?.message}`)
  }
  const defaultOf = new Map(defaults.data.map((d) => [d.server_id, proxyView(d)]))

  return (
    <WahaServersForm
      channels={numbers.data.map((n) => ({
        id: n.channel_id,
        name: `${n.organization_name} · ${n.channel_name}`,
        proxy: proxyView(n),
      }))}
      defaultUrl={DEFAULT_WAHA_URL}
      defaultServerUp={data?.length ? null : await probeDefaultServer()}
      servers={(data ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        baseUrl: s.base_url,
        last4: s.api_key_last4,
        maxSessions: s.max_sessions,
        engine: s.engine,
        usedSessions: s.used_sessions,
        enabled: s.enabled,
        signs: s.signs_webhooks,
        signedCount: s.signed_count,
        unsignedCount: s.unsigned_count,
        proxy: defaultOf.get(s.id) ?? null,
      }))}
    />
  )
}
