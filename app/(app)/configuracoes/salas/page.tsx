import { getTranslations } from 'next-intl/server'
import { notFound, redirect } from 'next/navigation'
import { RoomsView } from '@/components/settings/rooms/RoomsView'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import type { Room } from '@/lib/rooms'
import { visibleSettingsGroups } from '@/lib/settings-nav'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Salas (doc 12 §33). Confere a clínica ativa e clinic_settings.rooms_view no servidor; o banco
// confere de novo (RLS). Salas arquivadas não aparecem.
export default async function RoomsPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()

  if (!grants.has('clinic_settings.rooms_view')) {
    const first = visibleSettingsGroups((key) => grants.has(key))[0]?.items[0]
    if (first) redirect(first.href)
    notFound()
  }

  const db = await createSupabaseServerClient()
  const { data, error } = await db
    .from('rooms')
    .select('*')
    .eq('organization_id', org.id)
    .is('archived_at', null)
    .order('name', { ascending: true })
  if (error) throw new Error(`Salas: falha ao ler: ${error.message}`)

  const t = await getTranslations('rooms')
  return (
    <>
      <SettingsHeader title={t('title')} subtitle={t('subtitle')} />
      <RoomsView
        rooms={(data ?? []) as Room[]}
        canEdit={grants.has('clinic_settings.rooms_edit')}
      />
    </>
  )
}
