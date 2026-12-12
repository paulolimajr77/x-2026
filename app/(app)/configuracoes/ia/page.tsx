import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { AiSettingsView } from '@/components/settings/ai/AiSettingsView'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import type { AiPoint, AiProvider } from '@/lib/ai/catalog'
import { AI_MODULES } from '@/lib/ai/currency'
import { getActiveOrg, getMyPermissions, hasModule } from '@/lib/auth/guards'
import { isClinicAdmin } from '@/lib/roles/admin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Inteligência artificial (2.6). Exige ai_channels.agents_view e um módulo de IA; o banco confere
// de novo. Do cifrado nada chega aqui: a tabela só tem o final da chave.
export default async function AiSettingsPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const [grants, modules] = await Promise.all([
    getMyPermissions(),
    Promise.all(AI_MODULES.map((m) => hasModule(m))),
  ])
  if (!grants.has('ai_channels.agents_view') || !modules.includes(true)) notFound()

  const db = await createSupabaseServerClient()
  const [isAdmin, overview, credentials] = await Promise.all([
    isClinicAdmin(db, org.id),
    db.rpc('ai_point_overview', { p_org: org.id }),
    // A RLS só devolve linhas ao Administrador(a).
    db
      .from('ai_credentials')
      .select('provider, base_url, key_last4, enabled')
      .eq('organization_id', org.id),
  ])
  if (overview.error) throw new Error(`IA: falha ao ler os usos: ${overview.error.message}`)
  if (credentials.error) throw new Error(`IA: falha ao ler as chaves: ${credentials.error.message}`)
  const t = await getTranslations('aiSettings')

  return (
    <ClinicScope orgId={org.id}>
      <SettingsHeader title={t('title')} subtitle={t('subtitle')} />
      <AiSettingsView
        keys={
          isAdmin
            ? Object.fromEntries(
                credentials.data.map((c) => [
                  c.provider,
                  { last4: c.key_last4, baseUrl: c.base_url, enabled: c.enabled },
                ]),
              )
            : null
        }
        points={overview.data
          .filter((row) => row.module_on)
          .map((row) => ({
            point: row.point as AiPoint,
            ownProvider: row.own_provider ?? '',
            ownModel: row.own_model ?? '',
            platformReady: row.platform_ready,
            ownProviders: row.own_providers as AiProvider[],
          }))}
        canEdit={grants.has('ai_channels.agents_edit')}
      />
    </ClinicScope>
  )
}
