import { ChevronLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { CURRENCY_SYMBOL, MEMBER_STATUS_BADGE } from '@/components/admin/clinic-format'
import { AdminActionForm } from '@/components/admin/AdminActionForm'
import { InviteAdminForm } from '@/components/admin/invite-admin-form'
import { MaxUsersField } from '@/components/admin/MaxUsersField'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { setMaxUsers, setModule } from '@/lib/admin/actions'
import { getClinic, getClinicUsage, listMembers, listModules } from '@/lib/admin/data'
import { ADMIN_LOCALE } from '@/lib/admin/locale'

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
  const t = await getTranslations({ locale: ADMIN_LOCALE, namespace: 'admin' })
  const clinic = await getClinic(id)
  if (!clinic) notFound()
  const [modules, members, usage] = await Promise.all([
    listModules(id),
    listMembers(id),
    getClinicUsage(id),
  ])
  const errKey = typeof sp.erro === 'string' ? sp.erro : null
  const error = errKey && ADMIN_ERRORS.includes(errKey) ? errKey : null
  const symbol = CURRENCY_SYMBOL[clinic.currency]
  const data = [
    [t('list.country'), t(`countries.${clinic.country}`)],
    [t('list.currency'), symbol],
    [t('detail.locale'), clinic.locale],
    [t('detail.timezone'), clinic.timezone],
    [t('list.statusCol'), t(`statusOne.${clinic.status}`)],
  ]

  return (
    <>
      <Button asChild variant="link" className="mb-1 h-8 px-0">
        <Link href="/admin/clinics">
          <ChevronLeft aria-hidden="true" />
          {t('backToList')}
        </Link>
      </Button>
      <PageHeader
        breadcrumb={`${t('platform')} / ${t('clinics')}`}
        title={clinic.name}
        subtitle={clinic.slug}
      />

      {error ? (
        <Alert variant="danger" className="mb-4" data-testid="admin-error">
          {t(`errors.${error as 'generic'}`)}
        </Alert>
      ) : null}

      <div className="grid items-start gap-4 desk:grid-cols-2">
        <Card className="min-w-0" role="region" aria-labelledby="sec-modules">
          <CardContent>
            <h2 id="sec-modules" className="pb-3 text-[1.1em] font-semibold">
              {t('detail.modules')}
            </h2>
            <ul>
              {modules.map((m) => (
                <li key={m.module_key} className="border-t py-3">
                  <AdminActionForm
                    action={setModule.bind(null, id, m.module_key)}
                    className="flex flex-col gap-2"
                    data-testid={`module-${m.module_key}`}
                  >
                    <label className="flex min-h-11 items-center justify-between gap-3">
                      <span className="min-w-0 font-bold break-words">
                        {t(`modulesNames.${m.module_key as 'ai_agent'}`)}
                      </span>
                      {/* Interruptor no desenho; para o leitor de tela é uma caixa de marcar. A
                          chave remonta quando o valor salvo muda, para refletir o banco. */}
                      <Switch
                        key={String(m.enabled)}
                        role="checkbox"
                        name="enabled"
                        defaultChecked={m.enabled}
                      />
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <span className="text-xs text-muted-foreground">
                          {t('detail.allowance')} ({symbol})
                        </span>
                        <Input
                          name="allowance"
                          inputMode="decimal"
                          defaultValue={
                            m.ai_allowance_cents === null
                              ? ''
                              : (m.ai_allowance_cents / 100).toFixed(2)
                          }
                          className="w-28"
                        />
                      </label>
                      <Button type="submit" variant="outline">
                        {t('detail.save')}
                      </Button>
                    </div>
                  </AdminActionForm>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <Card role="region" aria-labelledby="sec-users">
            <CardContent className="flex flex-col gap-3">
              <h2 id="sec-users" className="text-[1.1em] font-semibold">
                {t('detail.maxUsers')}
              </h2>
              <AdminActionForm
                action={setMaxUsers.bind(null, id)}
                className="flex flex-col items-start gap-3"
                data-testid="max-users-form"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <MaxUsersField key={usage.max} initial={usage.max} />
                  <span className="text-muted-foreground" data-testid="max-users-usage">
                    {t('detail.usage', { used: usage.used })}
                  </span>
                </div>
                <Button type="submit">{t('detail.save')}</Button>
              </AdminActionForm>
              <p className="text-xs text-muted-foreground">{t('detail.maxUsersHelp')}</p>
            </CardContent>
          </Card>

          <Card role="region" aria-labelledby="sec-data">
            <CardContent className="flex flex-col gap-3">
              <h2 id="sec-data" className="text-[1.1em] font-semibold">
                {t('detail.data')}
              </h2>
              <dl className="flex flex-col gap-2">
                {data.map(([label, value]) => (
                  <div key={label} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-3">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-semibold break-words">{value}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>

      <Card className="mt-4 gap-0 py-0" role="region" aria-labelledby="sec-members">
        <h2 id="sec-members" className="px-[18px] py-4 text-[1.1em] font-semibold max-tab:px-3.5">
          {t('detail.members')}
        </h2>
        {members.length === 0 ? (
          <div className="flex flex-col gap-3 border-t p-[18px] max-tab:p-3.5">
            <p className="text-muted-foreground">{t('detail.noMembers')}</p>
            <InviteAdminForm orgId={id} />
          </div>
        ) : (
          <div className="border-t">
            <Table className="table-cards" data-testid="members-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t('detail.email')}</TableHead>
                  <TableHead>{t('detail.role')}</TableHead>
                  <TableHead>{t('detail.statusCol')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.map((m) => (
                  <TableRow key={m.user_id}>
                    <TableCell data-label={t('detail.email')} className="whitespace-normal">
                      <span className="break-all">{m.email}</span>
                    </TableCell>
                    <TableCell data-label={t('detail.role')} className="whitespace-normal">
                      <span className="break-words">{m.role_name ?? '—'}</span>
                    </TableCell>
                    <TableCell data-label={t('detail.statusCol')}>
                      <Badge variant={MEMBER_STATUS_BADGE[m.status] ?? 'neutral'}>
                        {t(`memberStatus.${m.status as 'active'}`)}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>
    </>
  )
}
