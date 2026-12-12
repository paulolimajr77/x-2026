import { WahaServersForm } from '@/components/admin/waha-servers-form'
import { requirePlatformAdmin } from '@/lib/admin/guard'
import { createSupabaseServerClient } from '@/lib/supabase/server'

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
      servers={(data ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        baseUrl: s.base_url,
        last4: s.api_key_last4,
        maxSessions: s.max_sessions,
        usedSessions: s.used_sessions,
        enabled: s.enabled,
        signs: s.signs_webhooks,
        signedCount: s.signed_count,
        unsignedCount: s.unsigned_count,
      }))}
    />
  )
}
