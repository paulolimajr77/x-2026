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

// A tela só recebe o FINAL de cada chave: o texto cifrado não sai de platform_list_waha_servers.
export default async function AdminWahaPage() {
  await requirePlatformAdmin()
  const db = await createSupabaseServerClient()
  const { data, error } = await db.rpc('platform_list_waha_servers')
  if (error) {
    if (error.message === 'platform_admin_required') await requirePlatformAdmin()
    throw new Error(`Admin: falha em platform_list_waha_servers: ${error.message}`)
  }

  return (
    <WahaServersForm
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
      }))}
    />
  )
}
