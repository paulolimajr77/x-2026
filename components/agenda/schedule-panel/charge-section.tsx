'use client'
// A cobrança decidida no ato (doc 12 §15b): o pacote ou plano que cobre o atendimento vem
// sugerido e marcado, mas a pessoa pode trocar para avulsa ou cortesia. Sem pacote, nada vem
// marcado.
import { useTranslations } from 'next-intl'
import { useId } from 'react'
import { money, type Money } from '@/components/finance/shared'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import type { ChargeChoice } from '@/lib/agenda/schedule-actions'
import { readOnlyPrice } from '@/lib/agenda/changed-price'
import { shortDate } from '@/components/sales/new-sale-panel/schedule-section'
import { cn } from '@/lib/utils'

/** O valor do rádio de uma venda. */
export const saleValue = (saleId: string) => `sale:${saleId}`

function Option({
  value,
  selected,
  title,
  badge,
  disabled = false,
  children,
}: {
  value: string
  selected: boolean
  title: string
  badge?: string
  /** Só leitura: à vista (e marcada, se for a gravada), mas não se escolhe. */
  disabled?: boolean
  children: React.ReactNode
}) {
  const id = useId()
  return (
    <label
      className={cn(
        'flex min-h-11 min-w-0 cursor-pointer items-start gap-3 rounded-lg border bg-card p-3',
        selected && 'border-brand bg-primary-soft',
        disabled && 'cursor-not-allowed',
      )}
    >
      <RadioGroupItem
        value={value}
        disabled={disabled}
        className="mt-0.5"
        aria-labelledby={id}
        aria-describedby={`${id}-about`}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <strong id={id} className="text-ink">
            {title}
          </strong>
          {badge ? <Badge>{badge}</Badge> : null}
        </span>
        <span id={`${id}-about`} className="flex flex-col gap-1.5 text-sm text-muted-foreground">
          {children}
        </span>
      </span>
    </label>
  )
}

export function ChargeSection({
  ready,
  loading,
  failed,
  sales,
  suggested,
  value,
  onChange,
  serviceName,
  price,
  onPrice,
  servicePriceCents,
  format,
  error,
  priceError,
  keep,
  priceHint,
  packageOnly = false,
  allowPending = packageOnly,
  showNoPackage = true,
  onSellPackage,
  selling = false,
  priceOverride,
  courtesy = 'choose',
}: {
  /** Paciente e serviço escolhidos. */
  ready: boolean
  loading: boolean
  failed: string | null
  sales: ChargeChoice[]
  suggested: string | null
  value: string
  onChange: (value: string) => void
  serviceName: string
  price: string
  onPrice: (price: string) => void
  servicePriceCents: number | null
  format: Money
  error: string | null
  priceError: string | null
  /** Na edição: continuar no pacote ou plano em que o atendimento está (valor "keep"). */
  keep?: { title: string; hint: string }
  /** Mais uma explicação sob o campo do valor. */
  priceHint?: string
  /** Serviço vendido só em pacote (1.10c): sem avulsa; aviso, "Vender pacote" e "a definir". */
  packageOnly?: boolean
  /** Mostra a opção "Cobrança a definir" (padrão: no serviço só de pacote). */
  allowPending?: boolean
  /** Mostra o aviso "ainda não tem o pacote" (na edição as vendas não são listadas). */
  showNoPackage?: boolean
  /** Abre a Nova venda com o paciente e o serviço; ausente = quem agenda não vende. */
  onSellPackage?: () => void
  selling?: boolean
  /**
   * 1.32-I: o valor vem da tabela e aparece só para leitura (o servidor usa o de tabela). Quem tem
   * "Alterar o preço do atendimento" abre o campo com a justificativa obrigatória.
   */
  priceOverride?: {
    allowed: boolean
    /** Quem não vê valores não recebe o valor só leitura (nem "Sem preço de tabela"). */
    seeMoney: boolean
    open: boolean
    onOpen: () => void
    /** "Cancelar alteração": fecha o campo e apaga o valor e a justificativa. */
    onCancel: () => void
    note: string
    onNote: (note: string) => void
    noteError: string | null
  }
  /**
   * A opção Cortesia (1.32, agenda.courtesy): escolher, só leitura (a cortesia já gravada, para quem
   * não tem a permissão) ou fora da lista.
   */
  courtesy?: 'choose' | 'readOnly' | 'hidden'
}) {
  const t = useTranslations('agenda.schedule.charge')
  const labelId = useId()
  const priceId = useId()
  const noteId = useId()
  const symbol = format.currency === 'EUR' ? '€' : 'R$'
  const chosen = sales.find((s) => saleValue(s.saleId) === value)
  const readOnly = priceOverride
    ? readOnlyPrice({
        seeMoney: priceOverride.seeMoney,
        allowed: priceOverride.allowed,
        hint: !!priceHint,
        error: !!priceError,
      })
    : null

  return (
    <Field data-testid="schedule-charge">
      <FieldLabel id={labelId}>{t('title')}</FieldLabel>
      {!ready ? (
        <FieldDescription>{t('pickFirst')}</FieldDescription>
      ) : loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('loading')}
        </p>
      ) : (
        <>
          {failed ? <Alert variant="danger">{failed}</Alert> : null}
          {packageOnly && showNoPackage && sales.length === 0 && !keep ? (
            <Alert variant="warn" data-testid="charge-no-package">
              <p>{t('noPackage', { service: serviceName })}</p>
              {onSellPackage ? (
                <Button
                  type="button"
                  variant="outline"
                  className="mt-2"
                  disabled={selling}
                  onClick={onSellPackage}
                >
                  {t('sellPackage')}
                </Button>
              ) : null}
            </Alert>
          ) : null}
          <RadioGroup value={value} onValueChange={onChange} aria-labelledby={labelId}>
            {keep ? (
              <Option value="keep" selected={value === 'keep'} title={keep.title}>
                <span>{keep.hint}</span>
              </Option>
            ) : null}
            {sales.map((sale) => (
              <Option
                key={sale.saleId}
                value={saleValue(sale.saleId)}
                selected={value === saleValue(sale.saleId)}
                title={t('sale')}
                badge={sale.saleId === suggested ? t('suggested') : undefined}
              >
                <span className="break-words">
                  {t('balance', {
                    service: serviceName,
                    remaining: sale.remaining,
                    quantity: sale.quantity,
                    unscheduled: sale.unscheduled,
                  })}
                </span>
                <Progress
                  value={(sale.remaining / sale.quantity) * 100}
                  aria-label={t('balanceBar', {
                    remaining: sale.remaining,
                    quantity: sale.quantity,
                  })}
                />
                {sale.periodEnd ? (
                  <span>{t('periodEnd', { date: shortDate(sale.periodEnd, format.locale) })}</span>
                ) : sale.validUntil ? (
                  <span>
                    {t('validUntil', { date: shortDate(sale.validUntil, format.locale) })}
                  </span>
                ) : null}
                {value === saleValue(sale.saleId) ? (
                  <span className="font-semibold text-ink">
                    {t('occupies', { remaining: sale.remaining })}
                  </span>
                ) : null}
              </Option>
            ))}
            {packageOnly ? null : (
              <Option value="single" selected={value === 'single'} title={t('single')}>
                <span>{t('singleHint')}</span>
              </Option>
            )}
            {courtesy === 'hidden' ? null : (
              <Option
                value="courtesy"
                selected={value === 'courtesy'}
                title={t('courtesy')}
                disabled={courtesy === 'readOnly'}
              >
                <span>{t('courtesyHint')}</span>
                {courtesy === 'readOnly' ? <span>{t('courtesyReadOnly')}</span> : null}
              </Option>
            )}
            {allowPending ? (
              <Option value="pending" selected={value === 'pending'} title={t('pending')}>
                <span>{t('pendingHint')}</span>
              </Option>
            ) : null}
          </RadioGroup>
          {packageOnly ? <FieldDescription>{t('howTo')}</FieldDescription> : null}
          {value === 'single' && priceOverride && !priceOverride.open && readOnly?.visible ? (
            <Field data-testid="schedule-price">
              {readOnly.value ? (
                <>
                  <FieldLabel>{t('price', { symbol })}</FieldLabel>
                  <p className="text-sm font-semibold text-ink" data-testid="schedule-price-value">
                    {price === '' ? t('noTablePrice') : `${price} ${symbol}`}
                  </p>
                </>
              ) : null}
              {priceHint ? <FieldDescription>{priceHint}</FieldDescription> : null}
              {priceError ? <FieldError>{priceError}</FieldError> : null}
              {priceOverride.allowed ? (
                <Button
                  type="button"
                  variant="link"
                  className="h-auto self-start p-0 max-desk:min-h-11"
                  onClick={priceOverride.onOpen}
                >
                  {t('changePrice')}
                </Button>
              ) : null}
            </Field>
          ) : null}
          {value === 'single' && (!priceOverride || priceOverride.open) ? (
            <Field>
              <FieldLabel htmlFor={priceId}>{t('price', { symbol })}</FieldLabel>
              <Input
                id={priceId}
                name="price"
                inputMode="decimal"
                autoComplete="off"
                value={price}
                aria-invalid={priceError ? true : undefined}
                onChange={(e) => onPrice(e.target.value)}
              />
              {servicePriceCents !== null ? (
                <FieldDescription>
                  {t('servicePrice', { amount: money(servicePriceCents, format) })}
                </FieldDescription>
              ) : null}
              {priceHint ? <FieldDescription>{priceHint}</FieldDescription> : null}
              {priceError ? <FieldError>{priceError}</FieldError> : null}
            </Field>
          ) : null}
          {value === 'single' && priceOverride?.open ? (
            <Field data-invalid={priceOverride.noteError ? true : undefined}>
              <FieldLabel htmlFor={noteId}>{t('priceNote')}</FieldLabel>
              <Textarea
                id={noteId}
                name="price_note"
                rows={2}
                maxLength={200}
                value={priceOverride.note}
                aria-invalid={priceOverride.noteError ? true : undefined}
                onChange={(e) => priceOverride.onNote(e.target.value)}
                placeholder={t('priceNotePlaceholder')}
              />
              {priceOverride.noteError ? <FieldError>{priceOverride.noteError}</FieldError> : null}
              <Button
                type="button"
                variant="link"
                className="h-auto self-start p-0 max-desk:min-h-11"
                onClick={priceOverride.onCancel}
              >
                {t('cancelPriceChange')}
              </Button>
            </Field>
          ) : null}
          {chosen && !chosen.hasOwner ? (
            <p className="text-xs font-semibold text-warn">{t('noOwner')}</p>
          ) : null}
        </>
      )}
      {error ? <FieldError>{error}</FieldError> : null}
    </Field>
  )
}
