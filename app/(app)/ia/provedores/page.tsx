import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { PageHeader } from '@/components/layout/PageHeader'
import { ProvidersView } from '@/components/settings/ai/ProvidersView'
import type { UseView } from '@/components/settings/ai/view'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import type { AiProvider } from '@/lib/ai/catalog'
import { decidePoint, type AiOrigin, type AiSource } from '@/lib/ai/choice'
import { catalogsByProvider } from '@/lib/ai/catalog-sync/picker'
import { AI_MODULES } from '@/lib/ai/currency'
import { AI_POINTS } from '@/lib/ai/points'
import { getActiveOrg, getMyPermissions, hasModule } from '@/lib/auth/guards'
import { isClinicAdmin } from '@/lib/roles/admin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Provedores de IA (2.6c). Exige ai_channels.agents_view e um módulo de IA; o banco confere de
// novo. Nenhuma chave, final de chave ou endereço chega aqui.
export default async function AiProvidersPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const [grants, modules] = await Promise.all([
    getMyPermissions(),
    Promise.all(AI_MODULES.map((m) => hasModule(m))),
  ])
  if (!grants.has('ai_channels.agents_view') || !modules.includes(true)) notFound()

  const db = await createSupabaseServerClient()
  const [isAdmin, overview, credentials, included, orgDefault, catalog] = await Promise.all([
    isClinicAdmin(db, org.id),
    db.rpc('ai_point_overview', { p_org: org.id }),
    db.rpc('ai_selectable_credentials', { p_org: org.id }),
    db.rpc('ai_included_overview', { p_org: org.id }),
    db
      .from('ai_org_model_default')
      .select('credential_id, model')
      .eq('organization_id', org.id)
      .maybeSingle(),
    db.rpc('ai_catalog_list'),
  ])
  const failed =
    overview.error ?? credentials.error ?? included.error ?? orgDefault.error ?? catalog.error
  if (failed || !overview.data || !credentials.data || !included.data) {
    throw new Error(`IA: falha ao ler os provedores: ${failed?.message}`)
  }
  // Os valores gastos são de quem pode ver o consumo; o banco confere de novo.
  const seesUsage = isAdmin || grants.has('ai_channels.usage_view')
  const usage = seesUsage ? await db.rpc('ai_budget_status', { p_org: org.id }) : null
  if (usage?.error) throw new Error(`IA: falha ao ler o consumo: ${usage.error.message}`)
  const t = await getTranslations('aiSettings')
  const catalogs = catalogsByProvider(catalog.data)

  const ownKeysFirst = included.data[0]?.own_keys_first ?? false
  const uses = AI_POINTS.map((point): UseView => {
    const rows = overview.data.filter((r) => r.point === point)
    const moduleOn = rows[0]?.module_on ?? false
    // Os textos do banco são os dos checks (mesmos valores dos tipos).
    const candidates = rows
      .filter((r) => r.source)
      .map((r) => ({
        source: r.source as AiSource,
        origin: r.origin as AiOrigin,
        credentialId: r.credential_id,
        provider: r.provider as AiProvider,
        model: r.model,
        enabled: r.enabled,
        validated: r.validated,
      }))
    const decision = decidePoint({ point, moduleOn, ownKeysFirst, candidates })
    const own = decision.steps.find((s) => s.source === 'own')
    return {
      point,
      moduleOn,
      label: decision.label,
      now: decision.chosen
        ? { model: decision.chosen.model, source: decision.chosen.source }
        : null,
      own: own
        ? { credentialId: own.credentialId, model: own.model, fromPoint: own.origin === 'point' }
        : null,
    }
  })

  return (
    <ClinicScope orgId={org.id}>
      <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
        <PageHeader
          breadcrumb={t('breadcrumb')}
          title={t('title')}
          subtitle={t('subtitle', { count: AI_POINTS.length })}
        />
        <ProvidersView
          uses={uses}
          credentials={credentials.data.map((c) => ({
            id: c.id,
            label: c.label,
            provider: c.provider as AiProvider,
            models: c.models_available ?? [],
            enabled: c.enabled,
            catalog: catalogs[c.provider],
          }))}
          included={{
            provider: (included.data[0]?.provider as AiProvider | null) ?? null,
            model: included.data[0]?.model ?? null,
            allowanceCents: included.data[0]?.allowance_usd_cents ?? null,
            priced: included.data[0]?.priced ?? true,
          }}
          usage={usage?.data?.[0] ?? null}
          orgDefault={
            orgDefault.data
              ? { credentialId: orgDefault.data.credential_id, model: orgDefault.data.model }
              : null
          }
          ownKeysFirst={ownKeysFirst}
          canEdit={grants.has('ai_channels.agents_edit')}
          isAdmin={isAdmin}
        />
      </main>
    </ClinicScope>
  )
}
