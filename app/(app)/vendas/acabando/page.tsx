import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { EndingTable, type EndingRow } from '@/components/sales/ending-table'
import { EmptyState } from '@/components/layout/EmptyState'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { todayIn } from '@/lib/dates'
import { createSupabaseServerClient } from '@/lib/supabase/server'

type EndingRpcRow = {
  sale_id: string
  patient_id: string | null
  patient_name: string | null
  service_name: string
  kind: 'package' | 'plan'
  quantity: number
  remaining: number
  period_end: string | null
  valid_until: string | null
}

// Planos e pacotes acabando (doc 12 §59). Mesma porta de entrada da lista de vendas: clínica
// ativa e sales.view no servidor, e de novo no banco. "Hoje" é o dia civil da clínica.
export default async function EndingSalesPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('sales.view')) notFound()
  const t = await getTranslations('sales.list')

  const db = await createSupabaseServerClient()
  const { data, error } = await db.rpc('ending_sales', {
    p_org: org.id,
    p_today: todayIn(org.timezone),
  })
  if (error) throw new Error(`Vendas: falha ao ler os planos acabando: ${error.message}`)

  const rows: EndingRow[] = ((data ?? []) as EndingRpcRow[]).map((row) => ({
    saleId: row.sale_id,
    patientId: row.patient_id,
    patientName: row.patient_name,
    serviceName: row.service_name,
    kind: row.kind,
    quantity: row.quantity,
    remaining: row.remaining,
    periodEnd: row.period_end,
    validUntil: row.valid_until,
  }))

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
      <ClinicScope orgId={org.id}>
        <PageHeader
          breadcrumb={t('ending.breadcrumb')}
          title={t('ending.title')}
          subtitle={t('ending.subtitle')}
          actions={
            <Button asChild variant="outline">
              <Link href="/vendas">
                <ArrowLeft aria-hidden="true" />
                {t('ending.back')}
              </Link>
            </Button>
          }
        />
        <Card className="gap-0 py-0 max-tab:py-0">
          {rows.length === 0 ? (
            <div className="p-3.5">
              <EmptyState
                title={t('ending.emptyTitle')}
                description={t('ending.emptyDescription')}
                action={
                  <Button asChild>
                    <Link href="/vendas">{t('ending.back')}</Link>
                  </Button>
                }
              />
            </div>
          ) : (
            <EndingTable
              rows={rows}
              format={{ currency: org.currency, locale: org.locale }}
              canRenew={grants.has('sales.create')}
            />
          )}
        </Card>
      </ClinicScope>
    </main>
  )
}
