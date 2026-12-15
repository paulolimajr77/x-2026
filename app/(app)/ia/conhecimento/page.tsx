import { notFound } from 'next/navigation'
import { KnowledgeView } from '@/components/knowledge/KnowledgeView'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions, hasModule } from '@/lib/auth/guards'
import { readKnowledge } from '@/lib/knowledge/list'
import { isClinicAdmin } from '@/lib/roles/admin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Conhecimento (2.12c): ai_channels.agents_view e o módulo ai_agent; o banco confere de novo.
export default async function KnowledgePage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const [grants, moduleOn] = await Promise.all([getMyPermissions(), hasModule('ai_agent')])
  if (!grants.has('ai_channels.agents_view') || !moduleOn) notFound()

  const db = await createSupabaseServerClient()
  const [screen, isAdmin] = await Promise.all([
    readKnowledge(db, org, false),
    isClinicAdmin(db, org.id),
  ])

  return (
    <ClinicScope orgId={org.id}>
      <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
        <KnowledgeView
          initial={screen}
          canEdit={grants.has('ai_channels.agents_edit')}
          isAdmin={isAdmin}
        />
      </main>
    </ClinicScope>
  )
}
