import { ChevronLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { CURRENCY_SYMBOL, MEMBER_STATUS_BADGE } from '@/components/admin/clinic-format'
import { AdminActionForm } from '@/components/admin/AdminActionForm'
import { ClinicTabs } from '@/components/admin/ClinicTabs'
import { CLINIC_TABS, type ClinicTab } from '@/components/admin/clinic-tabs'
import { IncludedAi } from '@/components/admin/IncludedAi'
import { includedAiView } from '@/components/admin/included-ai-view'
import { AiFallbackNotice, AiUsageSummary } from '@/components/settings/ai/AiUsageCard'
import { InviteAdminForm } from '@/components/admin/invite-admin-form'
import { MaxUsersField } from '@/components/admin/MaxUsersField'
import { ModuleToggle } from '@/components/admin/ModuleToggle'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { setAiAllowance, setMaxChannels, setMaxUsers } from '@/lib/admin/actions'
import {
  getAiAllowance,
  getChannelUsage,
  getClinic,
  getPlatformAiUsage,
  getClinicUsage,
  listAiCatalog,
  listMembers,
  listModules,
  listPlatformAiChoices,
  listPlatformAiKeys,
} from '@/lib/admin/data'
import { ADMIN_LOCALE } from '@/lib/admin/locale'
import { catalogsByProvider } from '@/lib/ai/catalog-sync/picker'
import { AI_CURRENCY_SYMBOL } from '@/lib/ai/currency'
import { centsToInput } from '@/lib/money'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ADMIN_ERRORS = [
  'slugTaken',
  'invalidName',
  'invalidCountry',
  'invalidTimezone',
  'alreadyHasMembers',
  'inviteFailed',
  'invalidEmail',
  'invalidAllowance',
  'aiNotSaved',
  'aiKeyNotSaved',
  'aiKeyNotValidated',
  'aiModelNotSaved',
  'aiModelPriceRequired',
  'userExists',
  'rateLimited',
  'emailNotConfigured',
  'invalidMaxUsers',
  'belowCurrentUsage',
  'invalidMaxChannels',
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
  const [modules, members, usage, allowance, channels, aiKeys, aiChoices, aiUsage, aiCatalog] =
    await Promise.all([
      listModules(id),
      listMembers(id),
      getClinicUsage(id),
      getAiAllowance(id),
      getChannelUsage(id),
      listPlatformAiKeys(id),
      listPlatformAiChoices(id),
      getPlatformAiUsage(id),
      listAiCatalog(),
    ])
  const enabledModules = new Set(modules.filter((m) => m.enabled).map((m) => m.module_key))
  // A criação pode falhar em mais de um passo (IA e convite): cada um vira um aviso.
  const errors = [sp.erro ?? []].flat().filter((key) => ADMIN_ERRORS.includes(key))
  const symbol = CURRENCY_SYMBOL[clinic.currency]
  const tAi = await getTranslations({ locale: ADMIN_LOCALE, namespace: 'adminAi' })
  const unpriced = [...new Set(aiChoices.filter((c) => !c.priced).map((c) => c.model))]
  // ?aba=members|ai abre direto na aba (link de outra tela).
  const tab: ClinicTab = CLINIC_TABS.find((key) => key === sp.aba) ?? 'overview'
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

      {errors.map((error) => (
        <Alert key={error} variant="danger" className="mb-4" data-testid="admin-error">
          {t(`errors.${error as 'generic'}`)}
        </Alert>
      ))}

      <ClinicTabs
        initial={tab}
        panels={{
          overview: (
            <div className="grid items-start gap-4 desk:grid-cols-2">
              <Card className="min-w-0" role="region" aria-labelledby="sec-modules">
                <CardContent>
                  <h2 id="sec-modules" className="pb-3 text-[1.1em] font-semibold">
                    {t('detail.modules')}
                  </h2>
                  <ul>
                    {modules.map((m) => (
                      <li
                        key={m.module_key}
                        className="border-t py-3"
                        data-testid={`module-${m.module_key}`}
                      >
                        <ModuleToggle
                          orgId={id}
                          moduleKey={m.module_key}
                          enabled={m.enabled}
                          label={t(`modulesNames.${m.module_key as 'ai_agent'}`)}
                        />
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

                <Card role="region" aria-labelledby="sec-channels">
                  <CardContent className="flex flex-col gap-3">
                    <h2 id="sec-channels" className="text-[1.1em] font-semibold">
                      {t('detail.maxChannels')}
                    </h2>
                    <AdminActionForm
                      action={setMaxChannels.bind(null, id)}
                      className="flex flex-col items-start gap-3"
                      data-testid="max-channels-form"
                    >
                      <MaxUsersField
                        key={channels.max}
                        initial={channels.max}
                        name="maxChannels"
                        max={50}
                        label={t('detail.maxChannels')}
                      />
                      <Button type="submit">{t('detail.save')}</Button>
                    </AdminActionForm>
                    <p className="text-xs text-muted-foreground">
                      {t('detail.channelsUsage', { used: channels.used })}
                    </p>
                  </CardContent>
                </Card>

                <Card role="region" aria-labelledby="sec-data">
                  <CardContent className="flex flex-col gap-3">
                    <h2 id="sec-data" className="text-[1.1em] font-semibold">
                      {t('detail.data')}
                    </h2>
                    <dl className="flex flex-col gap-2">
                      {data.map(([label, value]) => (
                        <div
                          key={label}
                          className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-3"
                        >
                          <dt className="text-muted-foreground">{label}</dt>
                          <dd className="font-semibold break-words">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </CardContent>
                </Card>
              </div>
            </div>
          ),
          members: (
            <Card className="gap-0 py-0" role="region" aria-labelledby="sec-members">
              <h2
                id="sec-members"
                className="px-[18px] py-4 text-[1.1em] font-semibold max-tab:px-3.5"
              >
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
          ),
          ai: (
            <IncludedAi
              orgId={id}
              view={includedAiView(
                aiKeys,
                aiChoices,
                enabledModules,
                catalogsByProvider(aiCatalog),
              )}
              allowance={
                // Uma cota só para a clínica toda, sempre em dólar (a moeda da clínica não entra).
                <Card className="min-w-0" role="region" aria-labelledby="sec-ai">
                  <CardContent className="flex flex-col gap-3">
                    <h3 id="sec-ai" className="text-[1.1em] font-semibold">
                      {t('detail.aiTitle')}
                    </h3>
                    <AdminActionForm
                      action={setAiAllowance.bind(null, id)}
                      className="flex flex-col items-start gap-3"
                      data-testid="ai-allowance-form"
                    >
                      <Field>
                        <FieldLabel htmlFor="ai-allowance">{t('detail.aiAllowance')}</FieldLabel>
                        <Input
                          // Remonta quando o valor salvo muda, para refletir o banco.
                          key={String(allowance)}
                          id="ai-allowance"
                          name="aiAllowance"
                          inputMode="decimal"
                          aria-describedby="ai-allowance-help"
                          defaultValue={allowance === null ? '' : centsToInput(allowance)}
                          className="max-w-40"
                        />
                        <FieldDescription id="ai-allowance-help">
                          {t('detail.aiAllowanceHelp')}
                        </FieldDescription>
                      </Field>
                      <p className="font-semibold" data-testid="ai-allowance-current">
                        {allowance === null
                          ? t('detail.aiAllowanceNone')
                          : t('detail.aiAllowanceCurrent', {
                              value: `${centsToInput(allowance)} ${AI_CURRENCY_SYMBOL}`,
                            })}
                      </p>
                      <Button type="submit">{t('detail.save')}</Button>
                    </AdminActionForm>
                    {unpriced.length > 0 ? (
                      <Alert variant="warn" data-testid="ai-unpriced">
                        {tAi('unpriced', { models: unpriced.join(', ') })}
                      </Alert>
                    ) : null}
                    {aiUsage ? (
                      <>
                        <AiFallbackNotice usage={aiUsage} admin />
                        <AiUsageSummary usage={aiUsage} admin />
                      </>
                    ) : null}
                  </CardContent>
                </Card>
              }
            />
          ),
        }}
      />
    </>
  )
}
