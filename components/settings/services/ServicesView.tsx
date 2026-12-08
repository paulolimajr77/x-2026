'use client'
import { ClipboardList, Plus, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useMemo, useState } from 'react'
import { EmptyState } from '@/components/layout/EmptyState'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Toggle } from '@/components/ui/toggle'
import { formatMoney, type Currency, type MoneyLocale } from '@/lib/money'
import { activePacks } from '@/lib/services/packs'
import { draftFromService, emptyDraft, type ServiceWithPrices } from '@/lib/services/schema'
import type { CountryCode } from '@/lib/country'
import { ServiceDialog } from './ServiceDialog'

type Filter = 'all' | 'active' | 'inactive'

export function ServicesView({
  services,
  canEdit,
  country,
  currency,
  locale,
  professionals,
}: {
  services: ServiceWithPrices[]
  canEdit: boolean
  country: CountryCode
  currency: Currency
  locale: MoneyLocale
  /** Profissionais de saúde ativos (passo "Profissionais" do serviço, 1.10d). */
  professionals: { id: string; name: string; left: boolean }[]
}) {
  const t = useTranslations('services')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [creating, setCreating] = useState(false)
  // "Registar pack" da Nova venda chega aqui com ?editar=<id> e já abre o serviço no editor (1.33).
  const requestedId = useSearchParams().get('editar')
  const [editingId, setEditingId] = useState<string | null>(() =>
    canEdit && requestedId && services.some((s) => s.id === requestedId) ? requestedId : null,
  )
  const ctx = { country, currency, locale, professionals }
  const money = (cents: number) => formatMoney(cents, currency, locale)

  const counts = useMemo(
    () => ({
      all: services.length,
      active: services.filter((s) => s.status === 'active').length,
      inactive: services.filter((s) => s.status === 'inactive').length,
    }),
    [services],
  )

  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase(locale)
    return services.filter(
      (s) =>
        (filter === 'all' || s.status === filter) &&
        (q === '' || s.name.toLocaleLowerCase(locale).includes(q)),
    )
  }, [services, filter, query, locale])

  const editing = editingId ? (services.find((s) => s.id === editingId) ?? null) : null

  const summaryOf = (s: ServiceWithPrices) =>
    [
      t('minutes', { min: s.duration_min }),
      s.sells_single && s.single_price_cents !== null ? t('fields.sell.single.title') : null,
      s.sells_package ? t('fields.sell.package.title') : null,
      s.sells_plan ? t('fields.sell.plan.title') : null,
    ]
      .filter(Boolean)
      .join(' · ')

  const priceCells = (s: ServiceWithPrices) => {
    const single =
      s.sells_single && s.single_price_cents !== null ? money(s.single_price_cents) : null
    // 1.33: coluna "Packs": "6 sessões · 500,00 €" e "+N" quando houver mais.
    let pack: string | null = null
    if (s.sells_package) {
      const [first, ...others] = activePacks(s.packs)
      if (first) {
        const label = t('packListing', {
          sessions: first.sessions,
          total: money(first.totalCents),
        })
        pack = others.length > 0 ? `${label} ${t('packsMore', { count: others.length })}` : label
      }
    }
    const monthly = s.terms.find((x) => x.months === 1)
    const plan =
      s.sells_plan && monthly ? t('perMonth', { price: money(monthly.monthlyCents) }) : null
    return { single, pack, plan }
  }

  const vatOf = (s: ServiceWithPrices) =>
    s.vat_mode === 'exempt'
      ? t('vatExemptShort')
      : s.vat_mode === 'rate' && s.vat_rate_bp !== null
        ? `${new Intl.NumberFormat(locale).format(s.vat_rate_bp / 100)}%`
        : null
  const showVat = country === 'PT'
  const columns = {
    service: t('columns.service'),
    duration: t('columns.duration'),
    single: t('columns.single'),
    package: t('columns.package'),
    plan: t('columns.plan'),
    vat: t('columns.vat'),
    status: t('columns.status'),
    actions: t('columns.actions'),
  }

  const newButton = canEdit ? (
    <Button type="button" onClick={() => setCreating(true)}>
      <Plus aria-hidden="true" />
      {t('new')}
    </Button>
  ) : null

  return (
    <div>
      <SettingsHeader title={t('title')} subtitle={t('subtitle')} actions={newButton} />

      {services.length === 0 ? (
        <EmptyState
          title={t('empty.title')}
          description={t('empty.description')}
          icon={<ClipboardList />}
          action={newButton}
        />
      ) : (
        <Card className="gap-0 py-0">
          <div className="flex flex-wrap items-center justify-between gap-3 px-[18px] py-3.5 max-tab:px-3.5">
            <div className="relative w-full max-w-md min-w-0 flex-1 basis-60">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                aria-label={t('searchLabel')}
                placeholder={t('searchPlaceholder')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="bg-background pl-9"
              />
            </div>
            <div role="group" aria-label={t('filtersLabel')} className="flex flex-wrap gap-2">
              {(['all', 'active', 'inactive'] as const).map((f) => (
                <Toggle
                  key={f}
                  variant="filter"
                  pressed={filter === f}
                  onPressedChange={() => setFilter(f)}
                >
                  {t(`filters.${f}`, { count: counts[f] })}
                </Toggle>
              ))}
            </div>
          </div>

          {shown.length === 0 ? (
            <p className="border-t p-6 text-center text-muted-foreground">{t('empty.filtered')}</p>
          ) : (
            <div className="border-t">
              <Table className="table-cards" data-testid="services-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>{columns.service}</TableHead>
                    <TableHead>{columns.duration}</TableHead>
                    <TableHead>{columns.single}</TableHead>
                    <TableHead>{columns.package}</TableHead>
                    <TableHead>{columns.plan}</TableHead>
                    {showVat ? <TableHead>{columns.vat}</TableHead> : null}
                    <TableHead>{columns.status}</TableHead>
                    {canEdit ? (
                      <TableHead data-actions>
                        <span className="sr-only">{columns.actions}</span>
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((s) => {
                    const cells = priceCells(s)
                    return (
                      <TableRow
                        key={s.id}
                        data-testid={`service-row-${s.name}`}
                        className={canEdit ? 'cursor-pointer' : undefined}
                        onClick={canEdit ? () => setEditingId(s.id) : undefined}
                      >
                        <TableCell data-label={columns.service} className="whitespace-normal">
                          <div className="min-w-28">
                            <span className="font-bold break-words text-ink">{s.name}</span>
                            {s.is_group_class ? (
                              <Badge variant="neutral" className="ml-2">
                                {t('groupBadge')}
                              </Badge>
                            ) : null}
                            {s.description ? (
                              <p className="text-xs break-words text-muted-foreground">
                                {s.description}
                              </p>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell data-label={columns.duration}>
                          {t('minutes', { min: s.duration_min })}
                        </TableCell>
                        <TableCell data-label={columns.single}>
                          {cells.single ?? t('noValue')}
                        </TableCell>
                        <TableCell data-label={columns.package} className="whitespace-normal">
                          {cells.pack ?? t('noValue')}
                        </TableCell>
                        <TableCell data-label={columns.plan}>
                          {cells.plan ?? t('noValue')}
                        </TableCell>
                        {showVat ? (
                          <TableCell data-label={columns.vat}>{vatOf(s) ?? t('noValue')}</TableCell>
                        ) : null}
                        <TableCell data-label={columns.status}>
                          <Badge variant={s.status === 'active' ? 'ok' : 'neutral'}>
                            {t(`status.${s.status}`)}
                          </Badge>
                        </TableCell>
                        {canEdit ? (
                          <TableCell
                            data-actions
                            data-label={columns.actions}
                            className="text-right"
                          >
                            <Button
                              type="button"
                              variant="outline"
                              aria-label={t('rowEditNamed', { name: s.name })}
                              onClick={(e) => {
                                e.stopPropagation()
                                setEditingId(s.id)
                              }}
                            >
                              {t('rowEdit')}
                            </Button>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </Card>
      )}

      {creating ? (
        <ServiceDialog
          mode="create"
          initial={emptyDraft(country)}
          ctx={ctx}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {editing ? (
        <ServiceDialog
          key={editing.id}
          mode="edit"
          initial={draftFromService(editing)}
          status={editing.status}
          headerSummary={summaryOf(editing)}
          ctx={ctx}
          onClose={() => setEditingId(null)}
        />
      ) : null}
    </div>
  )
}
