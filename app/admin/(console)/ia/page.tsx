import { AiSettingsForm } from '@/components/admin/ai-settings-form'
import { requirePlatformAdmin } from '@/lib/admin/guard'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// A tela só recebe o FINAL de cada chave: o texto cifrado não sai das funções platform_get_*.
export default async function AdminAiPage() {
  await requirePlatformAdmin()
  const db = await createSupabaseServerClient()
  const [keys, defaults] = await Promise.all([
    db.rpc('platform_get_ai_settings'),
    db.rpc('platform_get_ai_point_defaults'),
  ])
  const error = keys.error ?? defaults.error
  if (error) {
    if (error.message === 'platform_admin_required') await requirePlatformAdmin()
    throw new Error(`Admin: falha ao ler a IA da plataforma: ${error.message}`)
  }

  return (
    <AiSettingsForm
      keys={Object.fromEntries(
        (keys.data ?? []).map((k) => [k.provider, { last4: k.key_last4, baseUrl: k.base_url }]),
      )}
      defaults={Object.fromEntries((defaults.data ?? []).map((d) => [d.point, d]))}
      // Reserva do arquivo do servidor: à tela vai só se existe, nunca a chave.
      openaiFromEnv={Boolean(process.env.OPENAI_API_KEY)}
    />
  )
}
