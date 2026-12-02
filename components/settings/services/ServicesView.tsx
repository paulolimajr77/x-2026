'use client'
import { useTranslations } from 'next-intl'
import { useMemo, useState } from 'react'
import { EmptyState } from '@/components/layout/EmptyState'
import { formatMoney, type Currency, type MoneyLocale } from '@/lib/money'
import { packageListing } from '@/lib/services/pricing'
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
}: {
  services: ServiceWithPrices[]
  canEdit: boolean
  country: CountryCode
  currency: Currency
  locale: MoneyLocale
}) {
  const t = useTranslations('services')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [creating, setCreating] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const ctx = { country, currency, locale }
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
    let pack: string | null = null
    if (s.sells_package && s.single_price_cents !== null) {
      const l = packageListing(
        {
          singlePriceCents: s.single_price_cents,
          packageDiscountEnabled: s.package_discount_enabled,
        },
        s.tiers.map((x) => ({ minQty: x.minQty, unitCents: x.unitCents })),
      )
      pack =
        l.fromQty === null
          ? money(l.unitCents)
          : `${money(l.unitCents)} ${t('fromQty', { qty: l.fromQty })}`
    }
    const monthly = s.terms.find((x) => x.months === 1)
    const plan =
      s.sells_plan && monthly ? t('perMonth', { price: money(monthly.monthlyCents) }) : null
    return { single, pack, plan }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        {canEdit ? (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground"
          >
            {t('new')}
          </button>
        ) : null}
      </div>

      {services.length === 0 ? (
        <EmptyState
          title={t('empty.title')}
          description={t('empty.description')}
          action={
            canEdit ? (
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground"
              >
                {t('new')}
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <input
              type="search"
              aria-label={t('searchLabel')}
              placeholder={t('searchPlaceholder')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full max-w-xs rounded-md border bg-card px-3 py-2 text-sm"
            />
            <div role="group" aria-label={t('filtersLabel')} className="flex gap-2">
              {(['all', 'active', 'inactive'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                  className="rounded-full border px-3 py-1 text-sm aria-pressed:border-brand aria-pressed:bg-primary-soft"
                >
                  {t(`filters.${f}`, { count: counts[f] })}
                </button>
              ))}
            </div>
          </div>

          {shown.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              {t('empty.filtered')}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full text-left text-sm" data-testid="services-table">
                <thead className="border-b text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">{t('columns.service')}</th>
                    <th className="px-3 py-2 font-medium">{t('columns.duration')}</th>
                    <th className="px-3 py-2 font-medium">{t('columns.single')}</th>
                    <th className="px-3 py-2 font-medium">{t('columns.package')}</th>
                    <th className="px-3 py-2 font-medium">{t('columns.plan')}</th>
                    <th className="px-3 py-2 font-medium">{t('columns.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((s) => {
                    const cells = priceCells(s)
                    return (
                      <tr
                        key={s.id}
                        data-testid={`service-row-${s.name}`}
                        className={`border-b last:border-0 ${canEdit ? 'cursor-pointer hover:bg-accent' : ''}`}
                        onClick={canEdit ? () => setEditingId(s.id) : undefined}
                      >
                        <td className="px-3 py-2">
                          {canEdit ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setEditingId(s.id)
                              }}
                              className="text-left font-medium text-ink underline-offset-2 hover:underline"
                            >
                              {s.name}
                            </button>
                          ) : (
                            <span className="font-medium text-ink">{s.name}</span>
                          )}
                          {s.is_group_class ? (
                            <span className="ml-2 rounded-full border px-2 py-0.5 text-xs">
                              {t('groupBadge')}
                            </span>
                          ) : null}
                          {s.description ? (
                            <p className="text-xs text-muted-foreground">{s.description}</p>
                          ) : null}
                        </td>
                        <td className="px-3 py-2">{t('minutes', { min: s.duration_min })}</td>
                        <td className="px-3 py-2">{cells.single ?? t('noValue')}</td>
                        <td className="px-3 py-2">{cells.pack ?? t('noValue')}</td>
                        <td className="px-3 py-2">{cells.plan ?? t('noValue')}</td>
                        <td className="px-3 py-2">{t(`status.${s.status}`)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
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
