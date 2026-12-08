// SÓ SERVIDOR. As categorias e as formas de pagamento da clínica, como os painéis do financeiro as
// usam. Lê com o cliente da sessão e SEMPRE filtrado pela clínica.
import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { getTranslations } from 'next-intl/server'
import type { CategoryOption, MethodOption } from '@/components/finance/shared'
import { clinicPaymentMethods } from '@/lib/payment-methods'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import type { DefaultCategoryKey, EntryKind } from './schema'

export async function loadCategoryOptions(
  db: AppSupabaseClient,
  orgId: string,
): Promise<CategoryOption[]> {
  const { data, error } = await db
    .from('finance_categories')
    .select('id, kind, default_key, name, archived_at')
    .eq('organization_id', orgId)
    .order('created_at')
    .order('id')
  if (error) throw new Error(`Financeiro: falha ao ler as categorias: ${error.message}`)
  return (
    (data ?? []) as {
      id: string
      kind: EntryKind
      default_key: DefaultCategoryKey | null
      name: string | null
      archived_at: string | null
    }[]
  ).map((c) => ({
    id: c.id,
    kind: c.kind,
    defaultKey: c.default_key,
    name: c.name,
    archived: c.archived_at !== null,
  }))
}

export async function loadMethodOptions(
  db: AppSupabaseClient,
  org: ActiveOrg,
): Promise<MethodOption[]> {
  const [methods, t] = await Promise.all([
    db
      .from('org_payment_methods')
      .select('method_key, accepted, name')
      .eq('organization_id', org.id),
    getTranslations('paymentMethods'),
  ])
  if (methods.error) {
    throw new Error(`Financeiro: falha ao ler as formas de pagamento: ${methods.error.message}`)
  }
  return clinicPaymentMethods(org.country, methods.data ?? []).map((m) => ({
    key: m.key,
    label: m.name ?? t(m.key as Parameters<typeof t>[0]),
    accepted: m.accepted,
  }))
}
