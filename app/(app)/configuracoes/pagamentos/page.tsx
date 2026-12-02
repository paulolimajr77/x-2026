import { getTranslations } from 'next-intl/server'
import { notFound, redirect } from 'next/navigation'
import { PaymentMethodsView } from '@/components/settings/payment-methods/PaymentMethodsView'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { getCountryConfig } from '@/lib/country'
import { acceptedPaymentMethods } from '@/lib/payment-methods'
import { visibleSettingsGroups } from '@/lib/settings-nav'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Formas de pagamento (doc 12 §32). Confere a clínica ativa e payment_methods_view no servidor;
// o banco confere de novo (RLS).
export default async function PaymentMethodsPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()

  if (!grants.has('clinic_settings.payment_methods_view')) {
    const first = visibleSettingsGroups((key) => grants.has(key))[0]?.items[0]
    if (first) redirect(first.href)
    notFound()
  }

  const db = await createSupabaseServerClient()
  const { data, error } = await db
    .from('org_payment_methods')
    .select('method_key, accepted')
    .eq('organization_id', org.id)
  if (error) throw new Error(`Formas de pagamento: falha ao ler: ${error.message}`)

  const all = getCountryConfig(org.country).paymentMethods
  const accepted = acceptedPaymentMethods(org.country, data ?? [])
  const t = await getTranslations('paymentSettings')

  return (
    <>
      <h2 className="text-xl font-semibold text-ink">{t('title')}</h2>
      <p className="mt-1 mb-6 text-sm text-muted-foreground">{t('subtitle')}</p>
      <PaymentMethodsView
        all={all}
        accepted={accepted}
        canEdit={grants.has('clinic_settings.payment_methods_edit')}
      />
    </>
  )
}
