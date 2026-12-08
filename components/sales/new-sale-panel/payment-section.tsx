'use client'
// Pagamento (doc 12 §4c e §59): valor cheio, desconto, total; à vista, parcelado (lista editável
// com conferência da soma) ou por atendimento; forma de pagamento e "já recebi o primeiro".
import { useTranslations } from 'next-intl'
import { money, type MethodOption, type Money } from '@/components/finance/shared'
import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { INSTALLMENT_SHORTCUTS } from '@/lib/sales/draft'
import { MAX_INSTALLMENTS, type PaymentMode } from '@/lib/sales/payload'
import { Choice, Counter } from './shared'

export type InstallmentRow = { amount: string; due: string }

export function PaymentSection({
  format,
  symbol,
  fullCents,
  discountCents,
  totalCents,
  sessionAmounts,
  closedPack,
  canPerSession,
  discountText,
  defaultDiscountText,
  onDiscountText,
  discountError,
  mode,
  onMode,
  count,
  onCount,
  firstDue,
  onFirstDue,
  rows,
  onRow,
  sumCents,
  methods,
  method,
  onMethod,
  firstPaid,
  onFirstPaid,
  canFirstPaid,
}: {
  format: Money
  symbol: string
  fullCents: number | null
  discountCents: number | null
  totalCents: number | null
  /** Venda por atendimento: o valor de cada sessão, a última com os centavos que sobram (1.33). */
  sessionAmounts: number[] | null
  /** Pacote fechado (1.33): só o total, sem valor cheio nem desconto. */
  closedPack: boolean
  canPerSession: boolean
  /** Nulo = o desconto padrão da faixa ou da vigência; texto = a pessoa está alterando. */
  discountText: string | null
  defaultDiscountText: string
  onDiscountText: (text: string | null) => void
  discountError: string | null
  mode: PaymentMode
  onMode: (mode: PaymentMode) => void
  count: number
  onCount: (count: number) => void
  firstDue: string
  onFirstDue: (day: string) => void
  rows: InstallmentRow[]
  onRow: (index: number, change: Partial<InstallmentRow>) => void
  /** Soma das parcelas como digitadas; nulo se algum valor não é válido. */
  sumCents: number | null
  methods: MethodOption[]
  method: string
  onMethod: (key: string) => void
  firstPaid: boolean
  /** Só quem tem sales.first_paid vê a caixa (1.32-J1). */
  canFirstPaid: boolean
  onFirstPaid: (value: boolean) => void
}) {
  const t = useTranslations('sales.panel')
  const show = (cents: number | null) => (cents === null ? '—' : money(cents, format))
  const modes: PaymentMode[] = canPerSession
    ? ['upfront', 'installments', 'per_session']
    : ['upfront', 'installments']
  const sumOk = sumCents !== null && sumCents === totalCents
  // "5 × 83,33 € + 1 × 83,35 € (a última sessão leva os centavos)"; divisão exata: "5 × 60,00 €".
  const splitText = (() => {
    if (!sessionAmounts || sessionAmounts.length === 0) return '—'
    const last = sessionAmounts[sessionAmounts.length - 1]
    const first = sessionAmounts[0]
    if (sessionAmounts.length === 1 || last === first) {
      return t('perSessionEven', { count: sessionAmounts.length, unit: show(first) })
    }
    return t('perSessionSplit', {
      count: sessionAmounts.length - 1,
      unit: show(first),
      last: show(last),
    })
  })()

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 rounded-lg border bg-card p-3.5 text-sm">
        {closedPack ? null : (
          <>
            <dt className="text-muted-foreground">{t('fullPrice')}</dt>
            <dd className="text-right" data-testid="sale-full">
              {show(fullCents)}
            </dd>
            <dt className="flex items-center gap-2 text-muted-foreground">
              {t('discount')}
              {discountText === null ? (
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  onClick={() => onDiscountText(defaultDiscountText)}
                >
                  {t('changeDiscount')}
                </Button>
              ) : null}
            </dt>
            <dd className="text-right" data-testid="sale-discount">
              {show(discountCents)}
            </dd>
          </>
        )}
        <dt className="font-bold text-ink">{t('total')}</dt>
        <dd className="text-right font-bold text-ink" data-testid="sale-total">
          {show(totalCents)}
        </dd>
      </dl>
      {!closedPack && discountText !== null ? (
        <Field data-invalid={discountError ? true : undefined}>
          <FieldLabel htmlFor="sale-discount-input">
            {t('discountField', { currency: symbol })}
          </FieldLabel>
          <Input
            id="sale-discount-input"
            inputMode="decimal"
            autoComplete="off"
            value={discountText}
            aria-invalid={discountError ? true : undefined}
            onChange={(e) => onDiscountText(e.target.value)}
          />
          {discountError ? <FieldError>{discountError}</FieldError> : null}
        </Field>
      ) : null}

      <Choice<PaymentMode>
        label={t('mode')}
        value={mode}
        onChange={onMode}
        options={modes.map((m) => ({ value: m, label: t(`modes.${m}`) }))}
      />

      {mode === 'per_session' ? (
        <p className="text-sm text-muted-foreground" data-testid="per-session-hint">
          {t('perSessionHint', { split: splitText })}
        </p>
      ) : null}

      {mode === 'installments' ? (
        <Counter
          label={t('count')}
          value={count}
          onChange={onCount}
          min={2}
          max={MAX_INSTALLMENTS}
          shortcuts={INSTALLMENT_SHORTCUTS}
          shortcutLabel={(n) => t('countShortcut', { count: n })}
          minusLabel={t('countMinus')}
          plusLabel={t('countPlus')}
        />
      ) : null}

      {mode === 'upfront' ? (
        <Field>
          <FieldLabel htmlFor="sale-first-due">{t('due')}</FieldLabel>
          <Input
            id="sale-first-due"
            type="date"
            value={firstDue}
            onChange={(e) => onFirstDue(e.target.value)}
          />
        </Field>
      ) : null}

      {mode === 'installments' ? (
        <section aria-label={t('installmentsTitle')} className="flex flex-col gap-3">
          <Field>
            <FieldLabel htmlFor="sale-first-due">{t('firstDue')}</FieldLabel>
            <Input
              id="sale-first-due"
              type="date"
              value={firstDue}
              onChange={(e) => onFirstDue(e.target.value)}
            />
          </Field>
          <h3 className="text-sm font-bold text-ink">{t('installmentsTitle')}</h3>
          <ol className="flex flex-col gap-2">
            {rows.map((row, index) => (
              <li
                key={index}
                data-testid="sale-installment"
                className="grid grid-cols-2 items-center gap-2"
              >
                <Input
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={t('installmentAmount', { n: index + 1, currency: symbol })}
                  value={row.amount}
                  onChange={(e) => onRow(index, { amount: e.target.value })}
                />
                <Input
                  type="date"
                  aria-label={t('installmentDue', { n: index + 1 })}
                  value={row.due}
                  onChange={(e) => onRow(index, { due: e.target.value })}
                />
              </li>
            ))}
          </ol>
          <p
            role="status"
            data-testid="installments-sum"
            data-ok={sumOk ? 'true' : 'false'}
            className={
              sumOk ? 'text-xs text-muted-foreground' : 'text-xs font-semibold text-danger'
            }
          >
            {sumOk
              ? t('sumOk', { total: show(totalCents) })
              : t('sumOff', { sum: show(sumCents), total: show(totalCents) })}
          </p>
        </section>
      ) : null}

      <Field>
        <FieldLabel htmlFor="sale-method">{t('method')}</FieldLabel>
        <NativeSelect id="sale-method" value={method} onChange={(e) => onMethod(e.target.value)}>
          <NativeSelectOption value="">{t('noMethod')}</NativeSelectOption>
          {methods.map((m) => (
            <NativeSelectOption key={m.key} value={m.key}>
              {m.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>

      {canFirstPaid && mode !== 'per_session' ? (
        <Label className="flex min-h-11 items-center gap-3">
          <Checkbox checked={firstPaid} onCheckedChange={(v) => onFirstPaid(v === true)} />
          {t('firstPaid')}
        </Label>
      ) : null}
    </div>
  )
}
