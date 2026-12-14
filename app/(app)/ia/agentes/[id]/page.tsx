import { notFound } from 'next/navigation'
import { z } from 'zod'
import { AgentPage } from '@/components/agents/AgentPage'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { readAgent } from '@/lib/ai/agents/read'
import { getActiveOrg, getMyPermissions, hasModule } from '@/lib/auth/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Página do agente (2.9): mesma guarda da lista; agente de outra clínica ou arquivado = 404.
export default async function AgentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const org = await getActiveOrg()
  if (!org || !z.uuid().safeParse(id).success) notFound()
  const [grants, moduleOn] = await Promise.all([getMyPermissions(), hasModule('ai_agent')])
  if (!grants.has('ai_channels.agents_view') || !moduleOn) notFound()

  const agent = await readAgent(await createSupabaseServerClient(), org.id, id)
  if (!agent) notFound()

  return (
    <ClinicScope orgId={org.id}>
      <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
        <AgentPage
          agent={agent}
          timezone={org.timezone}
          canEdit={grants.has('ai_channels.agents_edit')}
          canPublish={grants.has('ai_channels.agents_publish')}
        />
      </main>
    </ClinicScope>
  )
}
