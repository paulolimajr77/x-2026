import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { PageHeader } from '@/components/layout/PageHeader'
import { clinicCounts } from '@/lib/admin/data'

export default async function AdminHome() {
  const t = await getTranslations('admin')
  const counts = await clinicCounts()

  return (
    <>
      <PageHeader title={t('dashboard')} />
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {counts.map((c) => (
          <li
            key={c.status}
            className="rounded-lg border bg-card p-4"
            data-testid={`count-${c.status}`}
          >
            <Link href={`/admin/clinics?status=${c.status}`} className="block">
              <span className="block text-3xl font-semibold text-ink">{c.total}</span>
              <span className="text-sm text-muted-foreground">{t(`status.${c.status}`)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}
