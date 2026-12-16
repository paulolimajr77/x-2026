import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { ChannelsList } from '@/components/channels/ChannelsList'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { protectionSchema } from '@/lib/channels/pacing'
import { restricaoQuePedeConfirmacao } from '@/lib/channels/restricao-na-reconexao'
import { formatInstant, todayIn, type InstantPreset } from '@/lib/dates'
import { loadAssignees } from '@/lib/inbox/read'
import { NAV, visibleNav } from '@/lib/nav'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { isClinicAdmin } from '@/lib/roles/admin'
import type { Json } from '@/lib/supabase/database.types'
import { createSupabaseServerClient } from '@/lib/supabase/server'

/** config->'protection' do canal; o que não passar no schema vale como o padrão. */
function storedProtection(config: Json) {
  const raw = config && typeof config === 'object' && !Array.isArray(config) && config.protection
  const parsed = protectionSchema.safeParse(raw || {})
  return parsed.success ? parsed.data : {}
}

// Canais (2.2). Mesma regra do item do menu (só permissão, sem módulo); o banco confere de novo.
export default async function ChannelsPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  const visible = visibleNav(
    NAV.filter((i) => i.key === 'channels'),
    (k) => grants.has(k),
    () => false,
  )
  if (visible.length === 0) notFound()

  const db = await createSupabaseServerClient()
  const [channels, pauses, clinic, waha, isAdmin] = await Promise.all([
    db
      .from('channels')
      .select(
        'id, kind, name, status, phone_e164, last_status_at, ai_test_mode, paused_at, config, restricted_at, restricted_code, health_hold_reason, health_hold_until',
      )
      .eq('organization_id', org.id)
      .in('kind', ['whatsapp_waha', 'whatsapp_meta'])
      .order('created_at'),
    db
      .from('channel_pauses')
      .select('id, starts_at, ends_at')
      .eq('organization_id', org.id)
      .is('cancelled_at', null)
      .gt('ends_at', new Date().toISOString())
      .order('starts_at'),
    db.from('organizations').select('max_channels').eq('id', org.id).single(),
    db.rpc('waha_available'),
    isClinicAdmin(db, org.id),
  ])
  const failed = channels.error ?? pauses.error ?? clinic.error ?? waha.error
  if (failed || !channels.data || !pauses.data || !clinic.data) {
    throw new Error(`Canais: falha ao ler: ${failed?.message}`)
  }
  const t = await getTranslations('whatsappChannels')
  const any = (...keys: PermissionKey[]) => keys.some((k) => grants.has(k))
  const canConnect = any('ai_channels.channels_connect', 'automations.whatsapp_connect')
  // Responsáveis por número: só quem pode ligar canais vê e muda.
  const [people, responsibles] = canConnect
    ? await Promise.all([
        loadAssignees(db, org.id),
        db.from('channel_responsibles').select('channel_id, user_id').eq('organization_id', org.id),
      ])
    : [[], { data: [], error: null }]
  if (responsibles.error) {
    throw new Error(`Canais: falha ao ler os responsáveis: ${responsibles.error.message}`)
  }
  const at = (value: string, preset: InstantPreset) =>
    formatInstant(value, org.locale, org.timezone, preset)

  return (
    <ClinicScope orgId={org.id}>
      <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
        <ChannelsList
          breadcrumb={t('breadcrumb')}
          canConnect={canConnect}
          people={people}
          canDisconnect={any('ai_channels.channels_disconnect', 'automations.whatsapp_disconnect')}
          isAdmin={isAdmin}
          maxChannels={clinic.data.max_channels}
          usedChannels={channels.data.filter((c) => c.status !== 'disabled').length}
          wahaAvailable={waha.data === true}
          today={todayIn(org.timezone)}
          timezone={org.timezone}
          pauses={pauses.data.map((p) => ({
            id: p.id,
            from: at(p.starts_at, 'dayMonth'),
            fromTime: at(p.starts_at, 'time'),
            to: at(p.ends_at, 'dayMonth'),
            toTime: at(p.ends_at, 'time'),
          }))}
          channels={channels.data
            .filter((c) => c.kind === 'whatsapp_waha')
            .map((c) => ({
              id: c.id,
              name: c.name,
              status: c.status,
              phone: c.phone_e164,
              changedAt: c.last_status_at ? at(c.last_status_at, 'dateTime') : null,
              changedDay: c.last_status_at ? at(c.last_status_at, 'dayMonthYear') : null,
              testMode: c.ai_test_mode,
              restricted: restricaoQuePedeConfirmacao(c, {
                conectado: c.status === 'connected',
                confirmou: false,
              }),
              hold:
                c.status !== 'disabled' &&
                (c.health_hold_reason === 'block_rate' || c.health_hold_reason === 'response_rate')
                  ? {
                      reason: c.health_hold_reason,
                      until: c.health_hold_until ? at(c.health_hold_until, 'dateTime') : null,
                    }
                  : null,
              paused: Boolean(c.paused_at),
              protection: storedProtection(c.config),
              responsibles: responsibles.data
                .filter((r) => r.channel_id === c.id)
                .map((r) => r.user_id),
            }))}
        />
      </main>
    </ClinicScope>
  )
}
