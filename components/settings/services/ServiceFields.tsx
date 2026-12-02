'use client'
import { useTranslations } from 'next-intl'
import {
  centsToInput,
  formatMoney,
  parseMoneyInput,
  type Currency,
  type MoneyLocale,
} from '@/lib/money'
import type { CountryCode } from '@/lib/country'
import {
  packageQuote,
  suggestPackageTiers,
  suggestPlanTerms,
  tierRanges,
  type Tier,
} from '@/lib/services/pricing'
import type { ServiceDraft } from '@/lib/services/schema'
import { Switch, TextArea, TextInput } from './Inputs'

export type FieldContext = {
  country: CountryCode
  currency: Currency
  locale: MoneyLocale
}

type SectionProps = {
  draft: ServiceDraft
  patch: (changes: Partial<ServiceDraft>) => void
  /** Campo -> mensagem traduzida (ou null). */
  error: (field: string) => string | null
  ctx: FieldContext
}

const DURATION_SHORTCUTS = [30, 45, 50, 60, 90]
const symbolOf = (currency: Currency) => (currency === 'EUR' ? '€' : 'R$')

// ---------------------------------------------------------------------------
// Passo 1: O básico
// ---------------------------------------------------------------------------
export function BasicsSection({ draft, patch, error }: SectionProps) {
  const t = useTranslations('services')
  return (
    <div className="flex flex-col gap-4">
      <TextInput
        label={t('fields.name')}
        value={draft.name}
        onChange={(name) => patch({ name })}
        error={error('name')}
        placeholder={t('fields.namePlaceholder')}
        maxLength={80}
        name="name"
      />
      <div>
        <TextInput
          label={t('fields.duration')}
          value={draft.durationMin}
          onChange={(durationMin) => patch({ durationMin })}
          error={error('durationMin')}
          hint={t('fields.durationHint')}
          inputMode="numeric"
          maxLength={3}
          name="durationMin"
        />
        <div
          role="group"
          aria-label={t('fields.durationShortcuts')}
          className="mt-2 flex flex-wrap gap-2"
        >
          {DURATION_SHORTCUTS.map((min) => (
            <button
              key={min}
              type="button"
              aria-pressed={draft.durationMin.trim() === String(min)}
              onClick={() => patch({ durationMin: String(min) })}
              className="rounded-full border px-3 py-1 text-xs aria-pressed:border-brand aria-pressed:bg-primary-soft"
            >
              {t('minutes', { min })}
            </button>
          ))}
        </div>
      </div>
      <TextArea
        label={t('fields.description')}
        value={draft.description}
        onChange={(description) => patch({ description })}
        error={error('description')}
        hint={t('fields.descriptionHint')}
        maxLength={500}
      />
      <Switch
        label={t('fields.groupClass')}
        hint={t('fields.groupClassHint')}
        checked={draft.isGroupClass}
        onChange={(isGroupClass) => patch({ isGroupClass })}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Passo 2: Como vender
// ---------------------------------------------------------------------------
export function SellSection({ draft, patch, error }: SectionProps) {
  const t = useTranslations('services')
  const options = [
    { key: 'single', field: 'sellsSingle' },
    { key: 'package', field: 'sellsPackage' },
    { key: 'plan', field: 'sellsPlan' },
  ] as const
  const message = error('sell')
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-base font-medium text-ink">{t('fields.sellTitle')}</legend>
      {options.map(({ key, field }) => (
        <label
          key={key}
          className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-[:checked]:border-brand has-[:checked]:bg-primary-soft"
        >
          <input
            type="checkbox"
            name={field}
            checked={draft[field]}
            onChange={(e) => patch({ [field]: e.target.checked })}
            className="mt-1 h-4 w-4"
          />
          <span>
            <span className="block text-sm font-medium text-ink">
              {t(`fields.sell.${key}.title`)}
            </span>
            <span className="block text-xs text-muted-foreground">
              {t(`fields.sell.${key}.description`)}
            </span>
          </span>
        </label>
      ))}
      <p className="text-xs text-muted-foreground">{t('fields.sellNote')}</p>
      {message ? (
        <p role="alert" className="text-xs text-destructive">
          {message}
        </p>
      ) : null}
    </fieldset>
  )
}

// ---------------------------------------------------------------------------
// Passo 3: Valores
// ---------------------------------------------------------------------------

/** Faixas digitadas que já são válidas (ordenadas), para as contas ao vivo. */
function validTiers(draft: ServiceDraft, locale: MoneyLocale): Tier[] {
  const out: Tier[] = []
  for (const t of draft.tiers) {
    const qty = /^\d{1,3}$/.test(t.minQty.trim()) ? Number(t.minQty.trim()) : NaN
    const cents = parseMoneyInput(t.unitPrice, locale)
    if (qty >= 2 && cents !== null && cents > 0) out.push({ minQty: qty, unitCents: cents })
  }
  return out.sort((a, b) => a.minQty - b.minQty)
}

export function ValuesSection({ draft, patch, error, ctx }: SectionProps) {
  const t = useTranslations('services')
  const { currency, locale, country } = ctx
  const symbol = symbolOf(currency)
  const money = (cents: number) => formatMoney(cents, currency, locale)
  const singleCents = parseMoneyInput(draft.singlePrice, locale)
  const showSingle = draft.sellsSingle || draft.sellsPackage
  const tiers = validTiers(draft, locale)
  const priced =
    singleCents !== null && singleCents > 0
      ? {
          singlePriceCents: singleCents,
          packageDiscountEnabled: draft.sellsPackage && draft.packageDiscountEnabled,
        }
      : null

  const setTier = (index: number, changes: Partial<ServiceDraft['tiers'][number]>) =>
    patch({ tiers: draft.tiers.map((x, i) => (i === index ? { ...x, ...changes } : x)) })

  const toggleTerm = (months: number) => {
    if (months === 1) return
    const has = draft.terms.some((x) => x.months === months)
    patch({
      terms: has
        ? draft.terms.filter((x) => x.months !== months)
        : [...draft.terms, { months, price: draft.monthlyPrice }].sort(
            (a, b) => a.months - b.months,
          ),
    })
  }

  const suggestTiers = () => {
    if (singleCents === null || singleCents <= 0) return
    patch({
      packageDiscountEnabled: true,
      tiers: suggestPackageTiers(singleCents).map((x) => ({
        minQty: String(x.minQty),
        unitPrice: centsToInput(x.unitCents),
      })),
    })
  }

  const monthlyCents = parseMoneyInput(draft.monthlyPrice, locale)
  const suggestTerms = () => {
    if (monthlyCents === null || monthlyCents <= 0) return
    const s = suggestPlanTerms(monthlyCents)
    const keep = draft.terms.filter((x) => ![3, 6, 12].includes(x.months))
    patch({
      terms: [
        ...keep,
        ...([3, 6, 12] as const).map((months) => ({ months, price: centsToInput(s[months]) })),
      ].sort((a, b) => a.months - b.months),
    })
  }

  const ranges = priced ? tierRanges(priced, tiers) : []
  const vatMessage = error('vat')

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h3 className="text-base font-medium text-ink">{t('fields.valuesTitle')}</h3>
        <p className="text-xs text-muted-foreground">{t('fields.valuesHint')}</p>
      </div>

      {showSingle ? (
        <TextInput
          label={t('fields.singlePrice')}
          value={draft.singlePrice}
          onChange={(singlePrice) => patch({ singlePrice })}
          error={error('singlePrice')}
          hint={t('fields.singlePriceHint')}
          prefix={symbol}
          inputMode="decimal"
          name="singlePrice"
        />
      ) : null}

      {draft.sellsPackage ? (
        <section
          className="flex flex-col gap-3 rounded-lg border p-3"
          aria-label={t('fields.packageTitle')}
        >
          <h4 className="text-sm font-semibold text-ink">{t('fields.packageTitle')}</h4>
          <Switch
            label={t('fields.discountToggle')}
            hint={t('fields.discountHint')}
            checked={draft.packageDiscountEnabled}
            onChange={(packageDiscountEnabled) => patch({ packageDiscountEnabled })}
          />
          {draft.packageDiscountEnabled ? (
            <div className="flex flex-col gap-3">
              {draft.tiers.map((tier, index) => {
                const qty = Number(tier.minQty)
                const valid = priced && tiers.find((x) => x.minQty === qty)
                const next = tiers.find((x) => x.minQty > qty)
                const quote = valid && priced ? packageQuote(priced, tiers, qty) : null
                return (
                  <div key={index} className="rounded-md border p-3" data-testid={`tier-${index}`}>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-ink">
                        {t('fields.tierN', { n: index + 1 })}
                      </span>
                      <button
                        type="button"
                        onClick={() => patch({ tiers: draft.tiers.filter((_, i) => i !== index) })}
                        className="text-xs text-destructive underline"
                      >
                        {t('fields.tierRemove')}
                      </button>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-3">
                      <TextInput
                        label={t('fields.tierFrom')}
                        value={tier.minQty}
                        onChange={(minQty) => setTier(index, { minQty })}
                        inputMode="numeric"
                        maxLength={3}
                      />
                      <TextInput
                        label={t('fields.tierPrice')}
                        value={tier.unitPrice}
                        onChange={(unitPrice) => setTier(index, { unitPrice })}
                        prefix={symbol}
                        inputMode="decimal"
                      />
                    </div>
                    {quote ? (
                      <p className="mt-2 text-xs text-muted-foreground">
                        {next
                          ? t('fields.tierRangeClosed', {
                              from: qty,
                              to: next.minQty - 1,
                              total: money(quote.totalCents),
                              saving: money(quote.discountCents),
                            })
                          : t('fields.tierRangeOpen', {
                              from: qty,
                              total: money(quote.totalCents),
                              saving: money(quote.discountCents),
                            })}
                      </p>
                    ) : null}
                  </div>
                )
              })}
              {error('tiers') ? (
                <p role="alert" className="text-xs text-destructive">
                  {error('tiers')}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => patch({ tiers: [...draft.tiers, { minQty: '', unitPrice: '' }] })}
                  className="rounded-md border px-3 py-1 text-sm"
                >
                  {t('fields.tierAdd')}
                </button>
                <button
                  type="button"
                  onClick={suggestTiers}
                  disabled={singleCents === null || singleCents <= 0}
                  className="rounded-md border px-3 py-1 text-sm disabled:opacity-50"
                >
                  {t('fields.tierSuggest')}
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {draft.sellsPlan ? (
        <section
          className="flex flex-col gap-3 rounded-lg border p-3"
          aria-label={t('fields.planTitle')}
        >
          <h4 className="text-sm font-semibold text-ink">{t('fields.planTitle')}</h4>
          <TextInput
            label={t('fields.monthly')}
            value={draft.monthlyPrice}
            onChange={(monthlyPrice) => patch({ monthlyPrice })}
            error={error('monthlyPrice')}
            hint={t('fields.monthlyHint')}
            prefix={symbol}
            inputMode="decimal"
            name="monthlyPrice"
          />
          <div>
            <span className="text-sm font-medium text-ink" id="sessions-label">
              {t('fields.sessionsPerWeek')}
            </span>
            <div
              className="mt-1 flex items-center gap-2"
              role="group"
              aria-labelledby="sessions-label"
            >
              <button
                type="button"
                aria-label={t('fields.sessionsLess')}
                onClick={() =>
                  patch({ planSessionsPerWeek: Math.max(1, draft.planSessionsPerWeek - 1) })
                }
                className="h-8 w-8 rounded-md border"
              >
                −
              </button>
              <output className="w-8 text-center text-sm" data-testid="sessions-per-week">
                {draft.planSessionsPerWeek}
              </output>
              <button
                type="button"
                aria-label={t('fields.sessionsMore')}
                onClick={() =>
                  patch({ planSessionsPerWeek: Math.min(14, draft.planSessionsPerWeek + 1) })
                }
                className="h-8 w-8 rounded-md border"
              >
                +
              </button>
            </div>
            {error('plan') ? (
              <p role="alert" className="mt-1 text-xs text-destructive">
                {error('plan')}
              </p>
            ) : null}
          </div>
          <div>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-ink">{t('fields.terms')}</span>
              <span className="text-xs text-muted-foreground">
                {t('fields.termsCount', { count: 1 + draft.terms.length })}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((months) => {
                const selected = months === 1 || draft.terms.some((x) => x.months === months)
                return (
                  <button
                    key={months}
                    type="button"
                    aria-pressed={selected}
                    disabled={months === 1}
                    title={months === 1 ? t('fields.termLocked') : undefined}
                    onClick={() => toggleTerm(months)}
                    className="h-8 min-w-8 rounded-md border px-2 text-sm aria-pressed:border-brand aria-pressed:bg-primary-soft disabled:cursor-not-allowed"
                  >
                    {months}
                  </button>
                )
              })}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t('fields.termLocked')}</p>
            {draft.terms.length > 0 ? (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {draft.terms.map((term) => (
                  <TextInput
                    key={term.months}
                    label={t('fields.termPrice', { months: term.months })}
                    value={term.price}
                    onChange={(price) =>
                      patch({
                        terms: draft.terms.map((x) =>
                          x.months === term.months ? { ...x, price } : x,
                        ),
                      })
                    }
                    prefix={symbol}
                    inputMode="decimal"
                  />
                ))}
              </div>
            ) : null}
            {error('terms') ? (
              <p role="alert" className="mt-1 text-xs text-destructive">
                {error('terms')}
              </p>
            ) : null}
            <button
              type="button"
              onClick={suggestTerms}
              disabled={monthlyCents === null || monthlyCents <= 0}
              className="mt-3 rounded-md border px-3 py-1 text-sm disabled:opacity-50"
            >
              {t('fields.termsSuggest')}
            </button>
          </div>
        </section>
      ) : null}

      {country === 'PT' ? (
        <fieldset className="flex flex-col gap-3 rounded-lg border p-3" data-testid="vat-block">
          <legend className="px-1 text-sm font-semibold text-ink">{t('fields.vatTitle')}</legend>
          <div role="radiogroup" aria-label={t('fields.vatMode')} className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="vatMode"
                checked={draft.vatMode === 'rate'}
                onChange={() => patch({ vatMode: 'rate' })}
              />
              {t('fields.vatRate')}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="vatMode"
                checked={draft.vatMode === 'exempt'}
                onChange={() => patch({ vatMode: 'exempt' })}
              />
              {t('fields.vatExempt')}
            </label>
          </div>
          {draft.vatMode === 'rate' ? (
            <TextInput
              label={t('fields.vatRateValue')}
              value={draft.vatRate}
              onChange={(vatRate) => patch({ vatRate })}
              suffix="%"
              inputMode="decimal"
              name="vatRate"
            />
          ) : null}
          {draft.vatMode === 'exempt' ? (
            <TextInput
              label={t('fields.vatReason')}
              value={draft.vatReason}
              onChange={(vatReason) => patch({ vatReason })}
              placeholder={t('fields.vatReasonPlaceholder')}
              maxLength={200}
              name="vatReason"
            />
          ) : null}
          {vatMessage ? (
            <p role="alert" className="text-xs text-destructive">
              {vatMessage}
            </p>
          ) : null}
        </fieldset>
      ) : null}

      {(priced && draft.sellsPackage) || (draft.sellsPlan && monthlyCents && monthlyCents > 0) ? (
        <section
          aria-label={t('summary.title')}
          className="rounded-lg bg-muted p-3"
          data-testid="summary"
        >
          <h4 className="text-sm font-semibold text-ink">{t('summary.title')}</h4>
          <ul className="mt-2 flex flex-col gap-1 text-xs text-ink">
            {priced && draft.sellsPackage ? (
              <>
                <li>{t('summary.single', { price: money(priced.singlePriceCents) })}</li>
                {ranges.map((r, i) => {
                  const range =
                    r.to === null
                      ? t('summary.rangeOpen', { from: r.from })
                      : t('summary.rangeClosed', { from: r.from, to: r.to })
                  if (i === 0) {
                    return (
                      <li key={r.from}>
                        {t('summary.tierFull', { range, price: money(r.unitCents) })}
                      </li>
                    )
                  }
                  const total = r.unitCents * r.from
                  const full = priced.singlePriceCents * r.from
                  const pct = Math.round(((full - total) / full) * 100)
                  return (
                    <li key={r.from}>
                      {t('summary.tierRow', {
                        range,
                        price: money(r.unitCents),
                        qty: r.from,
                        total: money(total),
                        pct,
                      })}
                    </li>
                  )
                })}
              </>
            ) : null}
            {draft.sellsPlan && monthlyCents && monthlyCents > 0 ? (
              <>
                <li>{t('summary.plan', { sessions: draft.planSessionsPerWeek })}</li>
                <li>{t('summary.term', { months: 1, price: money(monthlyCents) })}</li>
                {draft.terms.map((term) => {
                  const cents = parseMoneyInput(term.price, locale)
                  return cents && cents > 0 ? (
                    <li key={term.months}>
                      {t('summary.term', { months: term.months, price: money(cents) })}
                    </li>
                  ) : null
                })}
              </>
            ) : null}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
