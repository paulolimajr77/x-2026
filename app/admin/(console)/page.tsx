import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { ClinicsCard } from '@/components/admin/ClinicsCard'
import { NewClinicPanel } from '@/components/admin/new-clinic-panel'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent } from '@/components/ui/card'
import { clinicCounts, listClinics } from '@/lib/admin/data'
import { ADMIN_LOCALE } from '@/lib/admin/locale'

export default async function AdminHome() {
  const t = await getTranslations({ locale: ADMIN_LOCALE, namespace: 'admin' })
  const [counts, clinics] = await Promise.all([clinicCounts(), listClinics({})])

  return (
    <>
      <PageHeader
        breadcrumb={t('platform')}
        title={t('dashboardTitle')}
        subtitle={t('dashboardSubtitle')}
        actions={<NewClinicPanel />}
      />
      <ul className="mb-4 grid grid-cols-2 gap-4 desk:grid-cols-4">
        {counts.map((c) => (
          <li key={c.status} className="min-w-0" data-testid={`count-${c.status}`}>
            <Link href={`/admin/clinics?status=${c.status}`} className="block h-full rounded-xl">
              <Card className="h-full transition-colors hover:bg-muted">
                <CardContent className="flex flex-col gap-1.5">
                  <span className="text-muted-foreground">{t(`status.${c.status}`)}</span>
                  <span className="font-heading text-3xl font-bold text-ink">{c.total}</span>
                </CardContent>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
      <ClinicsCard clinics={clinics} />
    </>
  )
}
