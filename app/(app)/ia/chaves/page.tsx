import { notFound } from 'next/navigation'
import { KeysView, type KeyView } from '@/components/settings/ai/KeysView'
import { followsDefault } from '@/components/settings/ai/view'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import type { AiProvider } from '@/lib/ai/catalog'
import { usesByCredential } from '@/lib/ai/choice'
import { AI_MODULES } from '@/lib/ai/currency'
import { AI_POINTS } from '@/lib/ai/points'
import { getActiveOrg, hasModule } from '@/lib/auth/guards'
import { isClinicAdmin } from '@/lib/roles/admin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Chaves de acesso (2.6c): só o Administrador(a) e só com módulo de IA; o banco confere de novo
// (RLS de ai_credentials). Do cifrado nada chega aqui: a tabela só tem o final da chave.
export default async function AiKeysPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const db = await createSupabaseServerClient()
  const [isAdmin, modules] = await Promise.all([
    isClinicAdmin(db, org.id),
    Promise.all(AI_MODULES.map((m) => hasModule(m))),
  ])
  if (!isAdmin || !modules.includes(true)) notFound()

  const [credentials, uses, overview] = await Promise.all([
    db
      .from('ai_credentials')
      .select(
        'id, label, provider, key_last4, enabled, models_available, validated_at, validation_error',
      )
      .eq('organization_id', org.id)
      .order('label'),
    db.rpc('ai_credential_uses', { p_org: org.id }),
    db.rpc('ai_point_overview', { p_org: org.id }),
  ])
  const failed = credentials.error ?? uses.error ?? overview.error
  if (failed || !credentials.data || !uses.data || !overview.data) {
    throw new Error(`IA: falha ao ler as chaves: ${failed?.message}`)
  }

  const moduleOn = new Set(overview.data.filter((r) => r.module_on).map((r) => r.point))
  const own = new Set(uses.data.map((u) => u.use))
  const followers = AI_POINTS.filter((p) => followsDefault(p, moduleOn.has(p), own.has(p))).length
  const byKey = usesByCredential(uses.data)

  return (
    <ClinicScope orgId={org.id}>
      <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
        <KeysView
          followers={followers}
          keys={credentials.data.map((c): KeyView => {
            const where = byKey.get(c.id) ?? []
            return {
              id: c.id,
              label: c.label,
              // Os textos do banco são os dos checks.
              provider: c.provider as AiProvider,
              last4: c.key_last4,
              enabled: c.enabled,
              validated: c.validated_at !== null,
              error: c.validation_error as KeyView['error'],
              models: c.models_available?.length ?? null,
              uses: where,
              usedBy: where.reduce((n, use) => n + (use === 'default' ? followers : 1), 0),
            }
          })}
        />
      </main>
    </ClinicScope>
  )
}
