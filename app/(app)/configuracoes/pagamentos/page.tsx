import { notFound, redirect } from 'next/navigation'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { PaymentMethodsView } from '@/components/settings/payment-methods/PaymentMethodsView'
import { menuCan } from '@/lib/import/access'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { clinicPaymentMethods } from '@/lib/payment-methods'
import { visibleSettingsGroups } from '@/lib/settings-nav'
import { isClinicAdmin } from '@/lib/roles/admin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Formas de pagamento (doc 12 §32). Confere a clínica ativa e payment_methods_view no servidor;
// o banco confere de novo (RLS).
export default async function PaymentMethodsPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()

  if (!grants.has('clinic_settings.payment_methods_view')) {
    const first = visibleSettingsGroups(menuCan(grants))[0]?.items[0]
    if (first) redirect(first.href)
    notFound()
  }

  const db = await createSupabaseServerClient()
  const { data, error } = await db
    .from('org_payment_methods')
    .select('method_key, accepted, name')
    .eq('organization_id', org.id)
  if (error) throw new Error(`Formas de pagamento: falha ao ler: ${error.message}`)
  const settings = await db
    .from('org_settings')
    .select('entry_reopen_days')
    .eq('organization_id', org.id)
    .maybeSingle()
  if (settings.error) throw new Error(`Prazo de reabrir: falha ao ler: ${settings.error.message}`)

  return (
    <ClinicScope orgId={org.id}>
      <PaymentMethodsView
        methods={clinicPaymentMethods(org.country, data ?? [])}
        canEdit={grants.has('clinic_settings.payment_methods_edit')}
        // Sem linha da clínica em org_settings vale o padrão de fábrica (7 dias).
        reopenDays={settings.data?.entry_reopen_days ?? 7}
        // Só o Administrador muda o prazo (o banco confere de novo).
        canEditReopenDays={await isClinicAdmin(db, org.id)}
      />
    </ClinicScope>
  )
}
