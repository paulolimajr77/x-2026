import { notFound } from 'next/navigation'
import { SalesView } from '@/components/sales/sales-view'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { loadSaleOptions } from '@/lib/sales/read'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Vendas (doc 12 §4c). Confere a clínica ativa e sales.view no servidor; o banco confere de novo
// (RLS). Quem não pode registrar vendas (sales.create) não vê o botão "Nova venda". A lista é da
// tarefa 1.20.
export default async function SalesPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('sales.view')) notFound()

  const options = grants.has('sales.create')
    ? await loadSaleOptions(await createSupabaseServerClient(), org, {
        schedule: grants.has('agenda.create'),
        createPatient: grants.has('patients.create'),
        manageLists: grants.has('clinic_settings.profile_edit'),
      })
    : null

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
      <ClinicScope orgId={org.id}>
        <SalesView options={options} />
      </ClinicScope>
    </main>
  )
}
