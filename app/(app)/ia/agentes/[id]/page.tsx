import { notFound } from 'next/navigation'
import { z } from 'zod'
import { AgentPage } from '@/components/agents/AgentPage'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import type { AiProvider } from '@/lib/ai/catalog'
import { catalogsByProvider } from '@/lib/ai/catalog-sync/picker'
import { promiseLimitsOf } from '@/lib/ai/agents/promise-limits'
import { readAgent } from '@/lib/ai/agents/read'
import { readKnowledge } from '@/lib/knowledge/list'
import { isClinicAdmin } from '@/lib/roles/admin'
import { getActiveOrg, getMyPermissions, hasModule } from '@/lib/auth/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Página do agente (2.9): mesma guarda da lista; agente de outra clínica ou arquivado = 404.
export default async function AgentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const org = await getActiveOrg()
  if (!org || !z.uuid().safeParse(id).success) notFound()
  const [grants, moduleOn] = await Promise.all([getMyPermissions(), hasModule('ai_agent')])
  if (!grants.has('ai_channels.agents_view') || !moduleOn) notFound()

  const db = await createSupabaseServerClient()
  const [agent, isAdmin, credentials, catalog, materials, disclosure, promise, layers, points] =
    await Promise.all([
      readAgent(db, org.id, id),
      isClinicAdmin(db, org.id),
      db.rpc('ai_selectable_credentials', { p_org: org.id }),
      db.rpc('ai_catalog_list'),
      readKnowledge(db, org, false),
      db.rpc('disclosure_text', { p_org: org.id }),
      db.rpc('promise_limits', { p_org: org.id }),
      db.from('org_guardrail_layers').select('layer, enabled').eq('organization_id', org.id),
      db.rpc('ai_point_overview', { p_org: org.id }),
    ])
  if (!agent) notFound()
  if (disclosure.error) {
    throw new Error(`Agente: falha ao ler a apresentação: ${disclosure.error.message}`)
  }
  if (promise.error) {
    throw new Error(`Agente: falha ao ler os limites de preço: ${promise.error.message}`)
  }
  if (layers.error || points.error) {
    throw new Error(`Agente: falha ao ler as camadas: ${(layers.error ?? points.error)?.message}`)
  }
  if (credentials.error || catalog.error) {
    throw new Error(
      `Agente: falha ao ler as chaves: ${(credentials.error ?? catalog.error)?.message}`,
    )
  }
  const catalogs = catalogsByProvider(catalog.data)

  return (
    <ClinicScope orgId={org.id}>
      <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
        <AgentPage
          agent={agent}
          timezone={org.timezone}
          canEdit={grants.has('ai_channels.agents_edit')}
          canPublish={grants.has('ai_channels.agents_publish')}
          canKeys={isAdmin && grants.has('ai_channels.agents_publish')}
          credentials={(credentials.data ?? []).map((c) => ({
            id: c.id,
            label: c.label,
            provider: c.provider as AiProvider,
            models: c.models_available ?? [],
            enabled: c.enabled,
            catalog: catalogs[c.provider],
          }))}
          disclosureText={disclosure.data ?? ''}
          promiseLimits={promiseLimitsOf(promise.data)}
          currency={org.currency}
          guardrails={{
            layers: Object.fromEntries(layers.data.map((row) => [row.layer, row.enabled])),
            // Há alguma fonte de IA para o juiz desta camada (incluída ou chave própria).
            aiReady: points.data.some((row) => row.point === 'promise_semantic' && row.source),
          }}
          sources={materials.rows
            .filter((m) => m.status === 'ready')
            .map((m) => ({ id: m.id, name: m.name }))}
        />
      </main>
    </ClinicScope>
  )
}
