import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { InviteAdminForm } from '@/components/admin/invite-admin-form'
import { PageHeader } from '@/components/layout/PageHeader'
import { setMaxUsers, setModule } from '@/lib/admin/actions'
import { getClinic, getClinicUsage, listMembers, listModules } from '@/lib/admin/data'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ADMIN_ERRORS = [
  'slugTaken',
  'invalidSlug',
  'invalidName',
  'invalidCountry',
  'invalidTimezone',
  'alreadyHasMembers',
  'inviteFailed',
  'invalidEmail',
  'invalidAllowance',
  'userExists',
  'rateLimited',
  'emailNotConfigured',
  'invalidMaxUsers',
  'belowCurrentUsage',
  'generic',
]
const SYMBOL = { EUR: '€', BRL: 'R$' } as const

export default async function ClinicDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id } = await params
  if (!UUID.test(id)) notFound()
  const sp = await searchParams
  const t = await getTranslations('admin')
  const clinic = await getClinic(id)
  if (!clinic) notFound()
  const [modules, members, usage] = await Promise.all([
    listModules(id),
    listMembers(id),
    getClinicUsage(id),
  ])
  const errKey = typeof sp.erro === 'string' ? sp.erro : null
  const error = errKey && ADMIN_ERRORS.includes(errKey) ? errKey : null

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href="/admin/clinics" className="text-brand hover:underline">
          {t('backToList')}
        </Link>
      </p>
      <PageHeader title={clinic.name} subtitle={clinic.slug} />

      {error ? (
        <p
          role="alert"
          className="mb-4 rounded-md border border-destructive px-3 py-2 text-sm text-destructive"
          data-testid="admin-error"
        >
          {t(`errors.${error as 'generic'}`)}
        </p>
      ) : null}

      <section className="mb-8 rounded-lg border bg-card p-4" aria-labelledby="sec-data">
        <h2 id="sec-data" className="mb-3 font-semibold">
          {t('detail.data')}
        </h2>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">{t('list.country')}</dt>
            <dd>{t(`countries.${clinic.country}`)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t('list.currency')}</dt>
            <dd>{SYMBOL[clinic.currency]}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t('detail.locale')}</dt>
            <dd>{clinic.locale}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t('detail.timezone')}</dt>
            <dd>{clinic.timezone}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t('list.statusCol')}</dt>
            <dd>{t(`statusOne.${clinic.status}`)}</dd>
          </div>
        </dl>
      </section>

      <section className="mb-8 rounded-lg border bg-card p-4" aria-labelledby="sec-users">
        <h2 id="sec-users" className="mb-3 font-semibold">
          {t('detail.maxUsers')}
        </h2>
        <form
          action={setMaxUsers.bind(null, id)}
          className="flex flex-wrap items-center gap-3"
          data-testid="max-users-form"
        >
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">{t('detail.maxUsers')}</span>
            <input
              name="maxUsers"
              type="number"
              inputMode="numeric"
              min={1}
              max={500}
              defaultValue={usage.max}
              className="w-24 rounded-md border bg-background px-2 py-1"
            />
          </label>
          <span className="text-sm text-muted-foreground" data-testid="max-users-usage">
            {t('detail.usage', { used: usage.used })}
          </span>
          <button type="submit" className="rounded-md border px-3 py-1 text-sm">
            {t('detail.save')}
          </button>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">{t('detail.maxUsersHelp')}</p>
      </section>

      <section className="mb-8 rounded-lg border bg-card p-4" aria-labelledby="sec-modules">
        <h2 id="sec-modules" className="mb-3 font-semibold">
          {t('detail.modules')}
        </h2>
        <ul className="flex flex-col gap-3">
          {modules.map((m) => (
            <li key={m.module_key}>
              <form
                action={setModule.bind(null, id, m.module_key)}
                className="flex flex-wrap items-center gap-3"
                data-testid={`module-${m.module_key}`}
              >
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="enabled" defaultChecked={m.enabled} />
                  <span>{t(`modulesNames.${m.module_key as 'ai_agent'}`)}</span>
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-muted-foreground">
                    {t('detail.allowance')} ({SYMBOL[clinic.currency]})
                  </span>
                  <input
                    name="allowance"
                    inputMode="decimal"
                    defaultValue={
                      m.ai_allowance_cents === null ? '' : (m.ai_allowance_cents / 100).toFixed(2)
                    }
                    className="w-28 rounded-md border bg-background px-2 py-1"
                  />
                </label>
                <button type="submit" className="rounded-md border px-3 py-1 text-sm">
                  {t('detail.save')}
                </button>
              </form>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-lg border bg-card p-4" aria-labelledby="sec-members">
        <h2 id="sec-members" className="mb-3 font-semibold">
          {t('detail.members')}
        </h2>
        {members.length === 0 ? (
          <>
            <p className="mb-3 text-sm text-muted-foreground">{t('detail.noMembers')}</p>
            <InviteAdminForm orgId={id} />
          </>
        ) : (
          <table className="w-full text-left text-sm" data-testid="members-table">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1">{t('detail.email')}</th>
                <th className="py-1">{t('detail.role')}</th>
                <th className="py-1">{t('detail.statusCol')}</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.user_id}>
                  <td className="py-1">{m.email}</td>
                  <td className="py-1">{m.role_name ?? '—'}</td>
                  <td className="py-1">{t(`memberStatus.${m.status as 'active'}`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  )
}
