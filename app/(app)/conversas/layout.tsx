import { notFound } from 'next/navigation'
import { InboxShell } from '@/components/inbox/InboxShell'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions, hasModule } from '@/lib/auth/guards'
import { loadCounts, loadList } from '@/lib/inbox/read'
import type { InboxFilter } from '@/lib/inbox/types'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Caixa de entrada (2.4a). A clínica é sempre a ativa da sessão; quem vê conversas é decidido
// aqui e de novo dentro das funções do banco.
export default async function InboxLayout({ children }: { children: React.ReactNode }) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('ai_channels.conversations_view')) notFound()

  const db = await createSupabaseServerClient()
  const loadedAt = new Date().toISOString()
  const [counts, channels, ai] = await Promise.all([
    loadCounts(db, org.id, null),
    db.from('channels').select('id, name').eq('organization_id', org.id).order('name'),
    hasModule('ai_agent'),
  ])
  // Há quem espere uma pessoa: a caixa abre neles.
  const filter: InboxFilter = ai && counts.waiting_human > 0 ? 'waiting_human' : 'all'
  const rows = await loadList(db, org.id, { filter, channelId: null, search: '' })
  if (channels.error)
    throw new Error(`Conversas: falha ao ler os canais: ${channels.error.message}`)

  return (
    <ClinicScope orgId={org.id}>
      <InboxShell
        initialRows={rows}
        initialCounts={counts}
        loadedAt={loadedAt}
        channels={channels.data}
        timezone={org.timezone}
        ai={ai}
        initialFilter={filter}
      >
        {children}
      </InboxShell>
    </ClinicScope>
  )
}
