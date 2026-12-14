import { notFound } from 'next/navigation'
import { AgentsList } from '@/components/agents/AgentsList'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { readAgentList } from '@/lib/ai/agents/read'
import { getActiveOrg, getMyPermissions, hasModule } from '@/lib/auth/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Agentes de IA (2.9): ai_channels.agents_view e o módulo ai_agent; o banco confere de novo.
export default async function AgentsPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const [grants, moduleOn] = await Promise.all([getMyPermissions(), hasModule('ai_agent')])
  if (!grants.has('ai_channels.agents_view') || !moduleOn) notFound()

  const agents = await readAgentList(await createSupabaseServerClient(), org.id)

  return (
    <ClinicScope orgId={org.id}>
      <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
        <AgentsList agents={agents} canEdit={grants.has('ai_channels.agents_edit')} />
      </main>
    </ClinicScope>
  )
}
