import { getTranslations } from 'next-intl/server'
import { ClinicsCard } from '@/components/admin/ClinicsCard'
import { NewClinicPanel } from '@/components/admin/new-clinic-panel'
import { PageHeader } from '@/components/layout/PageHeader'
import { CLINIC_STATUSES, listClinics } from '@/lib/admin/data'
import { ADMIN_LOCALE } from '@/lib/admin/locale'

const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '')

export default async function ClinicsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sp = await searchParams
  const search = one(sp.q).slice(0, 100)
  const status = (CLINIC_STATUSES as string[]).includes(one(sp.status)) ? one(sp.status) : ''
  const country = ['BR', 'PT'].includes(one(sp.country)) ? one(sp.country) : ''
  const t = await getTranslations({ locale: ADMIN_LOCALE, namespace: 'admin' })
  const clinics = await listClinics({ search, status, country })

  return (
    <>
      <PageHeader
        breadcrumb={`${t('platform')} / ${t('clinics')}`}
        title={t('clinics')}
        subtitle={t('clinicsSubtitle')}
        actions={<NewClinicPanel />}
      />
      <ClinicsCard clinics={clinics} search={search} status={status} country={country} />
    </>
  )
}
