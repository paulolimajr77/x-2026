import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { ChannelsList } from '@/components/channels/ChannelsList'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions, hasModule } from '@/lib/auth/guards'
import { formatInstant } from '@/lib/dates'
import { NAV, neededModules, visibleNav } from '@/lib/nav'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Canais (2.2). Mesma regra do item do menu (permissão + um dos módulos); o banco confere de novo.
export default async function ChannelsPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const item = NAV.filter((i) => i.key === 'channels')
  const modules = neededModules(item)
  const [grants, enabled] = await Promise.all([
    getMyPermissions(),
    Promise.all(modules.map((m) => hasModule(m))),
  ])
  const visible = visibleNav(
    item,
    (k) => grants.has(k),
    (m) => enabled[modules.indexOf(m)] === true,
  )
  if (visible.length === 0) notFound()

  const db = await createSupabaseServerClient()
  const { data, error } = await db
    .from('channels')
    .select('id, name, status, phone_e164, last_status_at, ai_test_mode, paused_at, config')
    .eq('organization_id', org.id)
    .eq('kind', 'whatsapp_waha')
    .order('created_at')
  if (error) throw new Error(`Canais: falha ao ler: ${error.message}`)
  const t = await getTranslations('whatsappChannels')
  const any = (...keys: PermissionKey[]) => keys.some((k) => grants.has(k))

  return (
    <ClinicScope orgId={org.id}>
      <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
        <ChannelsList
          breadcrumb={t('breadcrumb')}
          canConnect={any('ai_channels.channels_connect', 'automations.whatsapp_connect')}
          canDisconnect={any('ai_channels.channels_disconnect', 'automations.whatsapp_disconnect')}
          channels={data.map((c) => ({
            id: c.id,
            name: c.name,
            status: c.status,
            phone: c.phone_e164,
            changedAt: c.last_status_at
              ? formatInstant(c.last_status_at, org.locale, org.timezone, 'dateTime')
              : null,
            testMode: c.ai_test_mode,
            paused: Boolean(c.paused_at),
            config: c.config,
          }))}
        />
      </main>
    </ClinicScope>
  )
}
