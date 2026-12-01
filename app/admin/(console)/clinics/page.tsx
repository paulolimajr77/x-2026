import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { NewClinicPanel } from '@/components/admin/new-clinic-panel'
import { EmptyState } from '@/components/layout/EmptyState'
import { PageHeader } from '@/components/layout/PageHeader'
import { CLINIC_STATUSES, listClinics } from '@/lib/admin/data'

const SYMBOL = { EUR: '€', BRL: 'R$' } as const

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
  const t = await getTranslations('admin')
  const clinics = await listClinics({ search, status, country })

  return (
    <>
      <PageHeader title={t('clinics')} actions={<NewClinicPanel />} />

      <form className="mb-6 flex flex-wrap items-end gap-3" role="search">
        <label className="flex flex-col gap-1 text-sm">
          {t('list.search')}
          <input
            name="q"
            defaultValue={search}
            className="rounded-md border bg-background px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t('list.statusFilter')}
          <select
            name="status"
            defaultValue={status}
            className="rounded-md border bg-background px-3 py-2"
          >
            <option value="">{t('list.all')}</option>
            {CLINIC_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`statusOne.${s}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t('list.countryFilter')}
          <select
            name="country"
            defaultValue={country}
            className="rounded-md border bg-background px-3 py-2"
          >
            <option value="">{t('list.all')}</option>
            <option value="BR">{t('countries.BR')}</option>
            <option value="PT">{t('countries.PT')}</option>
          </select>
        </label>
        <button type="submit" className="rounded-md border px-4 py-2 text-sm">
          {t('list.apply')}
        </button>
      </form>

      {clinics.length === 0 ? (
        <EmptyState title={t('list.empty')} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-left text-sm" data-testid="clinics-table">
            <thead className="border-b text-muted-foreground">
              <tr>
                <th className="px-3 py-2">{t('list.name')}</th>
                <th className="px-3 py-2">{t('list.slug')}</th>
                <th className="px-3 py-2">{t('list.country')}</th>
                <th className="px-3 py-2">{t('list.currency')}</th>
                <th className="px-3 py-2">{t('list.statusCol')}</th>
                <th className="px-3 py-2">{t('list.members')}</th>
              </tr>
            </thead>
            <tbody>
              {clinics.map((c) => (
                <tr
                  key={c.id}
                  className="border-b last:border-0"
                  data-testid={`clinic-row-${c.slug}`}
                >
                  <td className="px-3 py-2 font-medium">
                    <Link href={`/admin/clinics/${c.id}`} className="text-brand hover:underline">
                      {c.name}
                    </Link>
                  </td>
                  <td className="px-3 py-2">{c.slug}</td>
                  <td className="px-3 py-2">{t(`countries.${c.country}`)}</td>
                  <td className="px-3 py-2">{SYMBOL[c.currency]}</td>
                  <td className="px-3 py-2">{t(`statusOne.${c.status}`)}</td>
                  <td className="px-3 py-2">{c.members}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
